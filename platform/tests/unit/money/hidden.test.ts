/* Sales on links Amazon still hides (under 10 clicks; lib/server/money/hidden.ts). They are the creator's sales like
   any other: the statement pays them, at the rate of the links they could have come from, and the report emails, the
   CSV exports and the brand API count them, so no two of them disagree with the dashboard. */
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import { db } from '@/lib/server/db';
import { exportRows } from '@/lib/server/exports';
import { hiddenRateBps, hiddenRows } from '@/lib/server/money/hidden';
import { computeMonth } from '@/lib/server/money/statements';
import { brandReportData, monthlyReportData, reportClock, weeklyReportData } from '@/lib/server/reports/data';
import { monthPeriod } from '@/lib/server/reports/periods';
import { getMetrics } from '@/app/api/v1/_lib/queries';
import { hasDb } from '../support/db';
import { closeDb, creatorCampaignRule, makeWorld, sale, SETTINGS, statementOf, type World } from './fixtures';

const TODAY = '2026-12-18';
const run = (w: World, today = TODAY) => computeMonth('2026-12', { brandIds: [w.brandId], today, settings: SETTINGS });

/** what Amazon reports for a creator (or, with null, only for the campaign) beyond its links */
async function hidden(w: World, creatorId: string | null, day: string, cents: number, clicks = 4) {
  const orders = cents ? 1 : 0;
  await db().insert(s.unsplitDailyMetrics).values({
    brandId: w.brandId,
    campaignId: w.campaignId,
    creatorId,
    day,
    clicks,
    purchases: orders,
    totalPurchases: orders,
    salesCents: cents,
    totalSalesCents: cents,
  });
}
/** Amazon lists a hidden link, as zeros, on a day it was used */
const listed = (linkId: string, day: string) => db().insert(s.linkDailyMetrics).values({ linkId, day, masked: true });

describe('hiddenRateBps', () => {
  const rates = { manychat: 8000, 'manychat-growth': 8000, 'link-in-bio': 10_000, 'facebook-bio-button': 10_000 };
  it('is the lowest rate of the links it could have been', () => {
    expect(hiddenRateBps(rates, ['link-in-bio', 'facebook-bio-button'])).toBe(10_000);
    expect(hiddenRateBps(rates, ['manychat', 'link-in-bio'])).toBe(8000);
    expect(hiddenRateBps(rates, [])).toBe(8000);
  });
});

describe.skipIf(!hasDb)('hidden sales', () => {
  afterAll(closeDb);

  /** rates as on the live site: 80% on ManyChat, 100% on the bio links */
  async function world() {
    const w = await makeWorld();
    const c = w.creators[0];
    await creatorCampaignRule(w.brandId, w.campaignId, c.id, '2026-01-01', [8000, 10_000, 10_000]);
    return { w, c };
  }

  it('pays a sale Amazon reports for the creator but not for one link, on its own line', async () => {
    const { w, c } = await world();
    // the day of the sale Amazon listed the two bio links, not ManyChat: both pay 100%, so the rate is certain
    await listed(c.links['link-in-bio'], '2026-12-17');
    await listed(c.links['facebook-bio-button'], '2026-12-17');
    await listed(c.links.manychat, '2026-12-16');
    await hidden(w, c.id, '2026-12-16', 0, 7);
    await hidden(w, c.id, '2026-12-17', 3999, 9);
    await run(w);
    const st = (await statementOf(c.id, w.brandId, '2026-12'))!;
    expect(st.lines).toEqual([{ placement: null, rateBps: 10_000, baseCents: 3999, amountCents: 3999 }]);
    expect(st).toMatchObject({ status: 'open', salesBaseCents: 3999, settlingSalesCents: 3999, totalCents: 3999 });
    // running again changes nothing, and adds no second line
    await run(w);
    expect((await statementOf(c.id, w.brandId, '2026-12'))!.lines).toHaveLength(1);
  });

  it('pays the lowest rate it could be while that is unknown, then the link’s own once Amazon shows it', async () => {
    const { w, c } = await world();
    await listed(c.links.manychat, '2026-12-10');
    await listed(c.links['link-in-bio'], '2026-12-10');
    await hidden(w, c.id, '2026-12-10', 10_000);
    await sale(c.links['facebook-bio-button'], '2026-12-10', 5000);
    await run(w);
    expect((await statementOf(c.id, w.brandId, '2026-12'))!.lines).toEqual([
      { placement: 'facebook-bio-button', rateBps: 10_000, baseCents: 5000, amountCents: 5000 },
      { placement: null, rateBps: 8000, baseCents: 10_000, amountCents: 8000 },
    ]);
    // the sync then puts it on the link-in-bio link
    await db().delete(s.unsplitDailyMetrics).where(eq(s.unsplitDailyMetrics.creatorId, c.id));
    await db()
      .update(s.linkDailyMetrics)
      .set({ clicks: 11, purchases: 1, salesCents: 10_000, totalSalesCents: 10_000, masked: false })
      .where(eq(s.linkDailyMetrics.linkId, c.links['link-in-bio']));
    await run(w);
    expect((await statementOf(c.id, w.brandId, '2026-12'))!).toMatchObject({
      salesBaseCents: 15_000,
      totalCents: 15_000,
      lines: [
        { placement: 'link-in-bio', rateBps: 10_000, baseCents: 10_000 },
        { placement: 'facebook-bio-button', rateBps: 10_000, baseCents: 5000 },
      ],
    });
  });

  it('never pays one creator for another’s hidden sale, or for one Amazon ties to nobody', async () => {
    const w = await makeWorld({ creators: 2 });
    const [a, b] = w.creators;
    await hidden(w, a.id, '2026-12-05', 2000);
    await hidden(w, null, '2026-12-05', 9000);
    await run(w);
    expect((await statementOf(a.id, w.brandId, '2026-12'))!.salesBaseCents).toBe(2000);
    expect(await statementOf(b.id, w.brandId, '2026-12')).toBeNull();
  });

  it('falls back to links never seen with a click when none was listed that day', async () => {
    const { w, c } = await world();
    await sale(c.links.manychat, '2026-12-01', 1000); // shown, so it can't be the hidden one
    await hidden(w, c.id, '2026-12-09', 4000);
    const [row] = await hiddenRows(db(), {
      from: '2026-12-01',
      to: '2026-12-31',
      base: 'promoted',
      creatorIds: [c.id],
      salesOnly: true,
    });
    expect([...row.could].sort()).toEqual(['facebook-bio-button', 'link-in-bio', 'manychat-growth']);
  });

  it('is in the report emails, the printed report, the CSVs and the brand API, each adding up', async () => {
    const { w, c } = await world();
    await sale(c.links.manychat, '2026-11-10', 10_000);
    await hidden(w, c.id, '2026-11-12', 2500, 6);
    await hidden(w, null, '2026-11-12', 1500, 3);
    const clock = await reportClock({ today: TODAY });
    const month = monthPeriod('2026-11');

    const email = await monthlyReportData(w.brandId, clock, month);
    expect(email).toMatchObject({ final: 140, settling: 0, allFinal: true });
    expect(email.places.reduce((a, p) => a + p.sales, 0)).toBe(140);
    expect(email.places.at(-1)).toMatchObject({ placement: null, clicks: 9, sales: 40 });
    const week = await weeklyReportData(w.brandId, clock, {
      ...month,
      kind: 'Weekly',
      from: '2026-11-09',
      to: '2026-11-15',
    });
    expect(week.places.reduce((a, p) => a + p.sales, 0)).toBe(week.final);

    await computeMonth('2026-11', { brandIds: [w.brandId], today: TODAY, settings: SETTINGS });
    const print = await brandReportData(w.brandId, month, clock);
    expect(print.kpis).toMatchObject({ salesFinal: 140, clicks: 19 });
    expect(print.places.reduce((a, p) => a + p.sales, 0)).toBe(140);
    expect(print.places.at(-1)).toMatchObject({ name: 'Links under 10 clicks', sales: 40, commission: 20 });

    const range = { brandId: w.brandId, from: '2026-11-01', to: '2026-11-30', today: TODAY };
    const st = await exportRows({ kind: 'statements', ...range });
    const col = (name: string) => st[0].indexOf(name);
    expect(st[1][col('Final sales')]).toBe(125);
    expect(st[1][col('Settling sales')]).toBe(0);

    const total = { clicks: 19, salesCents: 14_000 };
    for (const group of ['day', 'creator', 'placement', 'campaign']) {
      const m = await getMetrics(w.brandId, { from: range.from, to: range.to, group });
      const rows = m.data as { clicks: number; salesCents: number }[];
      expect({
        clicks: rows.reduce((a, r) => a + r.clicks, 0),
        salesCents: rows.reduce((a, r) => a + r.salesCents, 0),
      }).toEqual(total);
    }
    const byCreator = (await getMetrics(w.brandId, { from: range.from, to: range.to, group: 'creator' })).data;
    expect(byCreator).toMatchObject([
      { creatorId: c.id, salesCents: 12_500 },
      { creatorId: null, salesCents: 1500 },
    ]);
    const first = await getMetrics(w.brandId, { from: range.from, to: range.to, group: 'placement', limit: '1' });
    const next = await getMetrics(w.brandId, {
      from: range.from,
      to: range.to,
      group: 'placement',
      limit: '1',
      cursor: first.nextCursor!,
    });
    expect([...first.data, ...next.data]).toMatchObject([{ placement: 'manychat' }, { placement: null }]);
  });

  it('a statement still settling never lists settling sales as final in the CSV', async () => {
    const { w, c } = await world();
    await sale(c.links.manychat, '2026-12-01', 3000); // final on Dec 18
    await sale(c.links.manychat, '2026-12-16', 7000);
    await run(w);
    const st = await exportRows({
      kind: 'statements',
      brandId: w.brandId,
      from: '2026-12-01',
      to: '2026-12-17',
      today: TODAY,
    });
    const row = Object.fromEntries(st[0].map((h, i) => [h, st[1][i]]));
    expect(row).toMatchObject({ Status: 'Settling', 'Final sales': 30, 'Settling sales': 70 });
  });
});
