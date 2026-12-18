/* The statement run (computeMonth): commission lines by placement and rate, rounded once per line; settling and
   final by the 14-day window; rules changing mid-month; retainers; the commission base setting; running twice. */
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import { db } from '@/lib/server/db';
import { addDays, parseMonth } from '@/lib/server/money/dates';
import { commissionCents } from '@/lib/server/money/maths';
import { loadRuleBook } from '@/lib/server/money/rules';
import { computeMonth } from '@/lib/server/money/statements';
import { hasDb, uid } from '../support/db';
import {
  addCampaign,
  addLink,
  campaignRule,
  auditRows,
  closeDb,
  creatorCampaignRule,
  creatorRule,
  enrol,
  makeWorld,
  PLACEMENTS,
  sale,
  SETTINGS,
  statementOf,
} from './fixtures';

const TODAY = '2026-12-07';
const run = (month: string, brandIds: string[], today = TODAY, settings = SETTINGS) =>
  computeMonth(month, { brandIds, today, settings });

describe.skipIf(!hasDb)('computeMonth', () => {
  afterAll(closeDb);

  it('works out commission per placement and rate, rounding each line once, half up', async () => {
    const w = await makeWorld();
    const c = w.creators[0];
    await sale(c.links.manychat, '2026-10-03', 12_345); // 10% = 1234.5 cents on its own
    await sale(c.links.manychat, '2026-10-04', 10_005); // 10% = 1000.5 cents on its own
    await sale(c.links['link-in-bio'], '2026-10-05', 33_333); // 8% = 2666.64
    const r = await run('2026-10', [w.brandId]);
    expect(r).toMatchObject({ month: '2026-10', status: 'final', finalThrough: '2026-10-31', created: 1, updated: 0 });

    const st = (await statementOf(c.id, w.brandId, '2026-10'))!;
    expect(st.status).toBe('final');
    expect(st.lines).toEqual([
      // per line: 22,350 * 10% = 2235 exactly (rounding each day would give 1235 + 1001 = 2236)
      { placement: 'manychat', rateBps: 1000, baseCents: 22_350, amountCents: 2235 },
      { placement: 'link-in-bio', rateBps: 800, baseCents: 33_333, amountCents: 2667 },
    ]);
    expect(st).toMatchObject({
      salesBaseCents: 55_683,
      settlingSalesCents: 0,
      commissionCents: 4902,
      retainerCents: 0,
      adjustmentsCents: 0,
      totalCents: 4902,
      finalThrough: '2026-10-31',
    });
    expect(st.computedAt).toBeInstanceOf(Date);
  });

  it('prices the ManyChat growth link at its own rate, and a rate above 100% (up to 150%)', async () => {
    // ManyChat 10%, link-in-bio 150%, Facebook bio button 6%, ManyChat growth 12.5%
    const w = await makeWorld({ brandRule: [1000, 15_000, 600, 1250] });
    const c = w.creators[0];
    await sale(c.links['manychat-growth'], '2026-10-03', 40_000); // 12.5% = 5000
    await sale(c.links.manychat, '2026-10-03', 10_000); // 10% = 1000
    await sale(c.links['link-in-bio'], '2026-10-04', 20_001); // 150% = 30001.5, half up
    await run('2026-10', [w.brandId]);
    const st = (await statementOf(c.id, w.brandId, '2026-10'))!;
    expect(st.lines).toEqual([
      { placement: 'manychat', rateBps: 1000, baseCents: 10_000, amountCents: 1000 },
      { placement: 'manychat-growth', rateBps: 1250, baseCents: 40_000, amountCents: 5000 },
      { placement: 'link-in-bio', rateBps: 15_000, baseCents: 20_001, amountCents: 30_002 },
    ]);
    expect(st).toMatchObject({ salesBaseCents: 70_001, commissionCents: 36_002, totalCents: 36_002 });
  });

  it('splits settling from final at the 14-day window and turns final on the right day', async () => {
    const w = await makeWorld();
    const c = w.creators[0];
    await sale(c.links.manychat, '2026-11-22', 10_000); // Nov 22 + 14 = Dec 6 < Dec 7: final
    await sale(c.links.manychat, '2026-11-23', 20_000); // Nov 23 + 14 = Dec 7: still settling
    await run('2026-11', [w.brandId], '2026-12-07');
    let st = (await statementOf(c.id, w.brandId, '2026-11'))!;
    expect(st).toMatchObject({
      status: 'open',
      finalThrough: '2026-11-22',
      salesBaseCents: 30_000,
      settlingSalesCents: 20_000,
    });
    // settling sales count in the estimate until they're final
    expect(st.commissionCents).toBe(3000);

    await run('2026-11', [w.brandId], '2026-12-14');
    st = (await statementOf(c.id, w.brandId, '2026-11'))!;
    expect(st).toMatchObject({ status: 'open', finalThrough: '2026-11-29', settlingSalesCents: 0 });

    await run('2026-11', [w.brandId], '2026-12-15');
    st = (await statementOf(c.id, w.brandId, '2026-11'))!;
    expect(st).toMatchObject({
      status: 'final',
      finalThrough: '2026-11-30',
      settlingSalesCents: 0,
      salesBaseCents: 30_000,
    });
  });

  it('prices each day by the rule in force that day when a creator rule starts mid-month', async () => {
    const w = await makeWorld();
    const c = w.creators[0];
    await creatorRule(w.brandId, c.id, '2026-10-16', [1500, 800, 600]);
    await sale(c.links.manychat, '2026-10-15', 10_000); // brand 10%
    await sale(c.links.manychat, '2026-10-16', 10_000); // own 15% from today
    await sale(c.links.manychat, '2026-10-31', 1_001); // own 15%: 150.15
    await run('2026-10', [w.brandId]);
    const st = (await statementOf(c.id, w.brandId, '2026-10'))!;
    expect(st.lines).toEqual([
      { placement: 'manychat', rateBps: 1500, baseCents: 11_001, amountCents: 1650 },
      { placement: 'manychat', rateBps: 1000, baseCents: 10_000, amountCents: 1000 },
    ]);
    expect(st.commissionCents).toBe(2650);
  });

  it('follows a brand default that changes mid-month, and merges days with the same rate into one line', async () => {
    const w = await makeWorld();
    const c = w.creators[0];
    await db().insert(s.commissionRules).values({
      brandId: w.brandId,
      effectiveFrom: '2026-10-10',
      rateManychatBps: 1200,
      rateLinkInBioBps: 800, // unchanged: the link-in-bio days before and after merge
      rateFbBioBps: 600,
      rateManychatGrowthBps: 1200,
    });
    await sale(c.links.manychat, '2026-10-09', 5_000);
    await sale(c.links.manychat, '2026-10-10', 5_000);
    await sale(c.links['link-in-bio'], '2026-10-09', 5_000);
    await sale(c.links['link-in-bio'], '2026-10-10', 5_000);
    await run('2026-10', [w.brandId]);
    const st = (await statementOf(c.id, w.brandId, '2026-10'))!;
    expect(st.lines).toEqual([
      { placement: 'manychat', rateBps: 1200, baseCents: 5_000, amountCents: 600 },
      { placement: 'manychat', rateBps: 1000, baseCents: 5_000, amountCents: 500 },
      { placement: 'link-in-bio', rateBps: 800, baseCents: 10_000, amountCents: 800 },
    ]);
  });

  it('prices by the campaign’s dated rule from its day: over the campaign’s own rates, under the creator’s rule', async () => {
    const w = await makeWorld({ creators: 2, campaignRates: [2000, 1000, 500] });
    const [a, b] = w.creators;
    await campaignRule(w.brandId, w.campaignId, '2026-10-16', [1500, 0, 800], 77_700); // its retainer is never paid
    await creatorRule(w.brandId, b.id, '2026-10-01', [1100, 1100, 1100]);
    await sale(a.links.manychat, '2026-10-15', 10_000); // campaign's own rates: 20%
    await sale(a.links.manychat, '2026-10-16', 10_000); // campaign rule from today: 15%
    await sale(a.links['link-in-bio'], '2026-10-20', 10_000); // campaign rule: 0%
    await sale(b.links.manychat, '2026-10-20', 10_000); // the creator's own rule wins: 11%
    await run('2026-10', [w.brandId]);
    expect(await statementOf(a.id, w.brandId, '2026-10')).toMatchObject({
      commissionCents: 3_500,
      retainerCents: 0,
      lines: [
        { placement: 'manychat', rateBps: 2000, baseCents: 10_000, amountCents: 2_000 },
        { placement: 'manychat', rateBps: 1500, baseCents: 10_000, amountCents: 1_500 },
        { placement: 'link-in-bio', rateBps: 0, baseCents: 10_000, amountCents: 0 },
      ],
    });
    expect((await statementOf(b.id, w.brandId, '2026-10'))!.lines).toEqual([
      { placement: 'manychat', rateBps: 1100, baseCents: 10_000, amountCents: 1_100 },
    ]);
  });

  it('a campaign rule on a campaign that follows the brand takes over from the brand default on its day', async () => {
    const w = await makeWorld(); // brand default 10% / 8% / 6%, campaign without rates
    const c = w.creators[0];
    await campaignRule(w.brandId, w.campaignId, '2026-10-11', [1250, 800, 600]);
    await sale(c.links.manychat, '2026-10-10', 10_000);
    await sale(c.links.manychat, '2026-10-11', 10_000);
    await run('2026-10', [w.brandId]);
    expect((await statementOf(c.id, w.brandId, '2026-10'))!.lines).toEqual([
      { placement: 'manychat', rateBps: 1250, baseCents: 10_000, amountCents: 1_250 },
      { placement: 'manychat', rateBps: 1000, baseCents: 10_000, amountCents: 1_000 },
    ]);
  });

  it('uses the campaign’s own rates over the brand default, 0% placements included', async () => {
    const w = await makeWorld({ campaignRates: [2000, 0, 0] });
    const c = w.creators[0];
    await sale(c.links.manychat, '2026-10-02', 10_000);
    await sale(c.links['facebook-bio-button'], '2026-10-02', 10_000);
    await run('2026-10', [w.brandId]);
    const st = (await statementOf(c.id, w.brandId, '2026-10'))!;
    expect(st.lines).toEqual([
      { placement: 'manychat', rateBps: 2000, baseCents: 10_000, amountCents: 2000 },
      { placement: 'facebook-bio-button', rateBps: 0, baseCents: 10_000, amountCents: 0 },
    ]);
  });

  it('gives a creator with a retainer and no sales a statement, from the rule in force on the 1st', async () => {
    const w = await makeWorld({ creators: 2 });
    const [a, b] = w.creators;
    await creatorRule(w.brandId, a.id, '2026-09-01', [1000, 800, 600], 40_000);
    await creatorRule(w.brandId, b.id, '2026-10-15', [1000, 800, 600], 25_000); // starts mid-October
    await run('2026-10', [w.brandId]);
    expect(await statementOf(a.id, w.brandId, '2026-10')).toMatchObject({
      retainerCents: 40_000,
      commissionCents: 0,
      totalCents: 40_000,
      lines: [],
    });
    expect(await statementOf(b.id, w.brandId, '2026-10')).toBeNull();
    await run('2026-11', [w.brandId]);
    expect(await statementOf(b.id, w.brandId, '2026-11')).toMatchObject({ retainerCents: 25_000, totalCents: 25_000 });
  });

  it('pays a retainer only for months the creator is active on the brand’s campaigns', async () => {
    const w = await makeWorld({ creators: 6, enrol: false });
    const [joinedMid, invited, joinedLate, ended, inactive, archived] = w.creators;
    for (const c of w.creators) await creatorRule(w.brandId, c.id, '2026-09-01', [1000, 800, 600], 10_000);
    await enrol(w.campaignId, joinedMid.id, { joinedAt: new Date('2026-10-20T15:00:00Z') });
    await enrol(w.campaignId, invited.id, { status: 'invited', joinedAt: null });
    await enrol(w.campaignId, joinedLate.id, { joinedAt: new Date('2026-11-01T00:30:00Z') });
    const endedCampaign = await addCampaign(w.brandId, { startsOn: '2026-06-01', endsOn: '2026-09-30' });
    await enrol(endedCampaign, ended.id);
    await enrol(w.campaignId, inactive.id);
    await db().update(s.creators).set({ status: 'inactive' }).where(eq(s.creators.id, inactive.id));
    await run('2026-10', [w.brandId]);
    expect(await statementOf(joinedMid.id, w.brandId, '2026-10')).toMatchObject({ retainerCents: 10_000 });
    for (const c of [invited, joinedLate, ended, inactive]) {
      expect(await statementOf(c.id, w.brandId, '2026-10')).toBeNull();
    }
    expect(await statementOf(joinedLate.id, w.brandId, '2026-11')).toBeNull(); // November not run yet
    await run('2026-11', [w.brandId]);
    expect(await statementOf(joinedLate.id, w.brandId, '2026-11')).toMatchObject({ retainerCents: 10_000 });

    // an archived brand pays no retainers
    await enrol(w.campaignId, archived.id);
    await db().update(s.brands).set({ archivedAt: new Date() }).where(eq(s.brands.id, w.brandId));
    await run('2026-11', [w.brandId]);
    expect(await statementOf(archived.id, w.brandId, '2026-11')).toBeNull();
    expect(await statementOf(joinedLate.id, w.brandId, '2026-11')).toMatchObject({ retainerCents: 0, totalCents: 0 });
  });

  it('prices a creator’s campaign terms above their brand rule, on that campaign only, and adds their retainers', async () => {
    const w = await makeWorld();
    const c = w.creators[0];
    const other = await addCampaign(w.brandId, { rates: [1800, 1800, 1800] });
    await enrol(other, c.id);
    const otherLink = await addLink(w.brandId, other, c.id, 'manychat');
    await creatorRule(w.brandId, c.id, '2026-09-01', [1100, 1100, 1100], 20_000);
    await creatorCampaignRule(w.brandId, w.campaignId, c.id, '2026-10-10', [2500, 2500, 2500], 5_000);
    await creatorCampaignRule(w.brandId, other, c.id, '2026-09-01', [0, 0, 0], 3_000);
    await sale(c.links.manychat, '2026-10-09', 10_000); // brand rule: 11%
    await sale(c.links.manychat, '2026-10-10', 10_000); // campaign terms from today: 25%
    await sale(otherLink, '2026-10-12', 10_000); // terms on the other campaign: 0% (over its 18%)
    await run('2026-10', [w.brandId]);
    expect(await statementOf(c.id, w.brandId, '2026-10')).toMatchObject({
      commissionCents: 1_100 + 2_500,
      // brand rule 20,000 + the other campaign's 3,000; the first campaign's terms start Oct 10, after the 1st
      retainerCents: 23_000,
      lines: [
        { placement: 'manychat', rateBps: 2500, baseCents: 10_000, amountCents: 2_500 },
        { placement: 'manychat', rateBps: 1100, baseCents: 10_000, amountCents: 1_100 },
        { placement: 'manychat', rateBps: 0, baseCents: 10_000, amountCents: 0 },
      ],
    });
    await run('2026-11', [w.brandId]);
    expect((await statementOf(c.id, w.brandId, '2026-11'))!.retainerCents).toBe(28_000);
  });

  it('writes one audit row per statement whose total a run changed, with the cause', async () => {
    const w = await makeWorld({ creators: 2 });
    const [a, b] = w.creators;
    await sale(a.links.manychat, '2026-10-02', 10_000);
    await sale(b.links.manychat, '2026-10-02', 20_000);
    await computeMonth('2026-10', { brandIds: [w.brandId], today: TODAY, settings: SETTINGS, cause: 'sync' });
    const idA = (await statementOf(a.id, w.brandId, '2026-10'))!.id;
    const idB = (await statementOf(b.id, w.brandId, '2026-10'))!.id;
    expect(await auditRows(idA)).toMatchObject([
      {
        action: 'statement.recompute',
        actorUserId: null,
        brandId: w.brandId,
        before: null,
        after: { totalCents: 1_000, cause: 'sync' },
      },
    ]);
    await sale(a.links.manychat, '2026-10-02', 15_000);
    await computeMonth('2026-10', { brandIds: [w.brandId], today: TODAY, settings: SETTINGS, cause: 'schedule' });
    expect((await auditRows(idA)).at(-1)).toMatchObject({
      action: 'statement.recompute',
      before: { totalCents: 1_000 },
      after: { totalCents: 1_500, month: '2026-10', cause: 'schedule' },
    });
    expect(await auditRows(idB)).toHaveLength(1); // unchanged: nothing more written
    await computeMonth('2026-10', { brandIds: [w.brandId], today: TODAY, settings: SETTINGS });
    expect(await auditRows(idA)).toHaveLength(2);
  });

  it('gives no statement for clicks without sales', async () => {
    const w = await makeWorld();
    await sale(w.creators[0].links.manychat, '2026-10-02', 0);
    await run('2026-10', [w.brandId]);
    expect(await statementOf(w.creators[0].id, w.brandId, '2026-10')).toBeNull();
  });

  it('pays on brand halo sales when the setting says total', async () => {
    const w = await makeWorld();
    const c = w.creators[0];
    await sale(c.links.manychat, '2026-10-02', 10_000, 15_000);
    await run('2026-10', [w.brandId]);
    expect((await statementOf(c.id, w.brandId, '2026-10'))!.commissionCents).toBe(1000);
    await run('2026-10', [w.brandId], TODAY, { ...SETTINGS, base: 'total' });
    expect((await statementOf(c.id, w.brandId, '2026-10'))!).toMatchObject({
      salesBaseCents: 15_000,
      commissionCents: 1500,
    });
  });

  it('is idempotent: a second run gives the same statements and lines', async () => {
    const w = await makeWorld({ creators: 3 });
    for (const [i, c] of w.creators.entries()) {
      await creatorRule(w.brandId, c.id, '2026-10-12', [1100 + i, 900, 700], i * 1000);
      for (const p of PLACEMENTS) {
        await sale(c.links[p], '2026-10-05', 1_234 * (i + 1));
        await sale(c.links[p], '2026-10-20', 4_321 * (i + 1));
      }
    }
    const first = await run('2026-10', [w.brandId]);
    expect(first).toMatchObject({ statements: 3, created: 3, updated: 0 });
    const snap = async () =>
      Promise.all(
        w.creators.map(async (c) => {
          const st = (await statementOf(c.id, w.brandId, '2026-10'))!;
          return { ...st, id: undefined, computedAt: undefined, updatedAt: undefined };
        }),
      );
    const before = await snap();
    const second = await run('2026-10', [w.brandId]);
    expect(second).toMatchObject({ statements: 3, created: 0, updated: 3 });
    expect(await snap()).toEqual(before);
    const [{ n }] = (await db().execute(
      sql`select count(*)::int as n from statements where brand_id = ${w.brandId}::uuid`,
    )) as unknown as { n: number }[];
    expect(n).toBe(3);
  });

  it('brings a statement down to zero when its sales are restated away, keeping its adjustments', async () => {
    const w = await makeWorld();
    const c = w.creators[0];
    await sale(c.links.manychat, '2026-10-02', 10_000);
    await run('2026-10', [w.brandId]);
    const st = (await statementOf(c.id, w.brandId, '2026-10'))!;
    await db().insert(s.adjustments).values({ statementId: st.id, kind: 'refund', amountCents: -250, note: 'Refund' });
    await sale(c.links.manychat, '2026-10-02', 0);
    await run('2026-10', [w.brandId]);
    expect(await statementOf(c.id, w.brandId, '2026-10')).toMatchObject({
      salesBaseCents: 0,
      commissionCents: 0,
      adjustmentsCents: -250,
      totalCents: -250,
      lines: [],
    });
  });

  it('only touches the brands asked for, and refuses a month that hasn’t started', async () => {
    const a = await makeWorld();
    const b = await makeWorld();
    await sale(a.creators[0].links.manychat, '2026-10-02', 10_000);
    await sale(b.creators[0].links.manychat, '2026-10-02', 10_000);
    await run('2026-10', [a.brandId]);
    expect(await statementOf(a.creators[0].id, a.brandId, '2026-10')).not.toBeNull();
    expect(await statementOf(b.creators[0].id, b.brandId, '2026-10')).toBeNull();
    await expect(run('2027-01', [a.brandId])).rejects.toThrow(/hasn’t started/);
  });

  it('falls back to the platform default for a brand with no rule of its own', async () => {
    // the only platform rule in this database, far in the past so other tests' brands (all with defaults) ignore it
    await db().insert(s.commissionRules).values({
      effectiveFrom: '2019-01-01',
      rateManychatBps: 500,
      rateLinkInBioBps: 400,
      rateFbBioBps: 300,
      rateManychatGrowthBps: 500,
    });
    const w = await makeWorld({ brandRule: null });
    await sale(w.creators[0].links['link-in-bio'], '2019-03-05', 10_000);
    await run('2019-03', [w.brandId]);
    expect((await statementOf(w.creators[0].id, w.brandId, '2019-03'))!.lines).toEqual([
      { placement: 'link-in-bio', rateBps: 400, baseCents: 10_000, amountCents: 400 },
    ]);
  });

  it(
    'agrees day by day with the in-memory rule book on a month of shifting rules (SQL periods vs ruleInForce)',
    { timeout: 120_000 },
    async () => {
      const w = await makeWorld({ creators: 4 }); // its first campaign follows the brand
      const tag = uid() + uid(); // a second campaign with its own rates, same brand
      const [camp2] = await db()
        .insert(s.campaigns)
        .values({
          brandId: w.brandId,
          slug: 'c2-' + tag,
          name: 'Second',
          productName: 'P',
          startsOn: '2020-01-01',
          aaCampaignId: 'aa2-' + tag,
          rateManychatBps: 1750,
          rateLinkInBioBps: 1250,
          rateFbBioBps: 0,
          rateManychatGrowthBps: 1750,
        })
        .returning({ id: s.campaigns.id });
      let seed = 7;
      const rand = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
      await db()
        .insert(s.commissionRules)
        .values([
          {
            brandId: w.brandId,
            effectiveFrom: '2026-10-07',
            rateManychatBps: 1111,
            rateLinkInBioBps: 777,
            rateFbBioBps: 333,
            rateManychatGrowthBps: 1111,
          },
          {
            brandId: w.brandId,
            effectiveFrom: '2026-10-21',
            rateManychatBps: 1234,
            rateLinkInBioBps: 0,
            rateFbBioBps: 999,
            rateManychatGrowthBps: 1234,
          },
        ]);
      await creatorRule(w.brandId, w.creators[0].id, '2026-10-03', [1500, 1500, 1500]);
      await creatorRule(w.brandId, w.creators[0].id, '2026-10-18', [1600, 0, 1600]);
      await creatorRule(w.brandId, w.creators[1].id, '2026-10-25', [2500, 2500, 2500]);
      await creatorRule(w.brandId, w.creators[2].id, '2026-11-02', [3000, 3000, 3000]); // after the month: unused
      // campaign rules on both campaigns: one that follows the brand, one with its own rates
      await campaignRule(w.brandId, w.campaignId, '2026-10-12', [1350, 650, 250]);
      await campaignRule(w.brandId, w.campaignId, '2026-10-27', [1450, 750, 0]);
      await campaignRule(w.brandId, camp2.id, '2026-10-09', [1900, 1400, 300]);
      // and a creator's own terms on one campaign, from mid-month
      await creatorCampaignRule(w.brandId, camp2.id, w.creators[3].id, '2026-10-14', [2750, 50, 1250]);
      const extraLinks: { creatorId: string; placement: (typeof PLACEMENTS)[number]; id: string }[] = [];
      for (const c of w.creators) {
        for (const p of PLACEMENTS) {
          const [l] = await db()
            .insert(s.trackingLinks)
            .values({
              brandId: w.brandId,
              campaignId: camp2.id,
              creatorId: c.id,
              placement: p,
              url: 'https://www.amazon.com/dp/B000TEST',
              aaCampaignId: 'aa2-' + tag,
              aaAdgroupId: 'ag2-' + c.id,
              aaCreativeId: p,
            })
            .returning({ id: s.trackingLinks.id });
          extraLinks.push({ creatorId: c.id, placement: p, id: l.id });
        }
      }
      const daily: {
        creatorId: string;
        campaignId: string;
        placement: (typeof PLACEMENTS)[number];
        day: string;
        cents: number;
      }[] = [];
      const { first, last } = parseMonth('2026-10');
      const rowsToInsert: (typeof s.linkDailyMetrics.$inferInsert)[] = [];
      for (let day = first; day <= last; day = addDays(day, 1)) {
        for (const c of w.creators) {
          for (const p of PLACEMENTS) {
            for (const [campaignId, linkId] of [
              [w.campaignId, c.links[p]],
              [camp2.id, extraLinks.find((x) => x.creatorId === c.id && x.placement === p)!.id],
            ]) {
              if (rand() < 0.4) continue;
              const cents = Math.floor(rand() * 20_000);
              rowsToInsert.push({ linkId, day, salesCents: cents, totalSalesCents: cents });
              daily.push({ creatorId: c.id, campaignId, placement: p, day, cents });
            }
          }
        }
      }
      await db().insert(s.linkDailyMetrics).values(rowsToInsert);
      await run('2026-10', [w.brandId]);

      // expected: price every day with RuleBook.ratesFor, then group and round per line as the statement does
      const book = await loadRuleBook(db(), { through: last, brandIds: [w.brandId] });
      for (const c of w.creators) {
        const lines = new Map<string, { placement: string; rateBps: number; baseCents: number }>();
        for (const d of daily.filter((x) => x.creatorId === c.id)) {
          const rate = book.ratesFor({ creatorId: c.id, brandId: w.brandId, campaignId: d.campaignId, day: d.day })
            .rates[d.placement];
          const key = d.placement + ':' + rate;
          const line = lines.get(key) ?? { placement: d.placement, rateBps: rate, baseCents: 0 };
          line.baseCents += d.cents;
          lines.set(key, line);
        }
        const expected = [...lines.values()]
          .filter((l) => l.baseCents !== 0)
          .map((l) => ({ ...l, amountCents: commissionCents(l.baseCents, l.rateBps) }))
          .sort(
            (a, b) =>
              PLACEMENTS.indexOf(a.placement as never) - PLACEMENTS.indexOf(b.placement as never) ||
              b.rateBps - a.rateBps,
          );
        const st = (await statementOf(c.id, w.brandId, '2026-10'))!;
        expect(st.lines).toEqual(expected);
        expect(st.commissionCents).toBe(expected.reduce((t, l) => t + l.amountCents, 0));
      }
    },
  );
});
