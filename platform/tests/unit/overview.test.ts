/* The brand overview (getBrandOverview, lib/overview.ts) against a brute-force count of the same rows: whatever days
   are chosen, the headline, the tiles, every placement and every creator are those days' own figures and add up.
   Before 18 Dec the overview read only how long a range was ("Last month" showed the latest 30 days), and shorter
   ranges scaled the 30-day figures. The session is stood in for, since the data functions need a request. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';
import { overviewFor, PLACE_KEYS, type View } from '@/lib/overview';
import { addDays, compareFromParam, daysBetween, presetSpan, rangeOf, spanFromParams, type Span } from '@/lib/range';
import type { Viewer } from '@/lib/server/viewer';
import { hasDb, testDb } from './support/db';
import { closeAppDb, enrol, makeBrand, makeCampaign, makeCreator, makeLink, makeUser } from './amazon/fixtures';

const session = vi.hoisted(() => ({ viewer: null as Viewer | null }));
vi.mock('@/lib/server/viewer', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/server/viewer')>();
  return { ...mod, requireActor: vi.fn(async () => session.viewer), getViewer: vi.fn(async () => session.viewer) };
});
const { getBrandOverview, listPlacementTotals, listBrandCreators } = await import('@/lib/data/brand');
const { getTrendDays, getTrends } = await import('@/lib/data/admin');

type Row = {
  who: string | null;
  place: string;
  day: string;
  clicks: number;
  purchases: number;
  salesCents: number;
};

describe('ranges from the address', () => {
  const last = addDays(new Date().toISOString().slice(0, 10), -1);
  it('takes real days in either order, ending yesterday at the latest', () => {
    expect(spanFromParams('2026-11-01', '2026-11-30')).toEqual({ start: '2026-11-01', end: '2026-11-30' });
    expect(spanFromParams('2026-11-30', '2026-11-01')).toEqual({ start: '2026-11-01', end: '2026-11-30' });
    expect(spanFromParams(addDays(last, -3), '2999-01-01')).toEqual({ start: addDays(last, -3), end: last });
  });
  it.each([
    [undefined, undefined],
    ['2026-02-30', '2026-03-01'],
    ['2026-11-01', undefined],
    ["1'; drop table brands", '2026-11-30'],
    ['2999-01-01', '2999-01-31'],
  ])('reads %s to %s as the last 30 days', (a, b) => {
    expect(spanFromParams(a, b)).toEqual(presetSpan('last30'));
  });
  it('is at most a year long', () => {
    const r = spanFromParams('1990-01-01', '2026-11-30');
    expect(daysBetween(r.start, r.end) + 1).toBe(366);
  });
  it('names a preset’s days as the preset', () => {
    expect(rangeOf(presetSpan('lastMonth')).key).toBe('lastMonth');
    expect(rangeOf({ start: '2026-11-03', end: '2026-11-04' }).key).toBe('custom');
    expect([compareFromParam('none'), compareFromParam('lastMonth'), compareFromParam('x')]).toEqual([
      'none',
      'lastMonth',
      'previous',
    ]);
  });
});

describe.skipIf(!hasDb)('the overview for any days', () => {
  const { db, client: pg } = testDb();
  const today = new Date().toISOString().slice(0, 10);
  const last = addDays(today, -1);
  const cut = addDays(today, -15);
  const rows: Row[] = [];
  let brandId = '';
  const names = new Map<string, string>();
  const KEY: Record<string, string> = { manychat: 'mc', 'link-in-bio': 'lib', 'facebook-bio-button': 'fb' };

  beforeAll(async () => {
    session.viewer = {
      userId: await makeUser(db, 'admin'),
      sessionId: 'test',
      role: 'admin',
      name: 'Admin',
      email: 'a@test.example',
      image: null,
      brandIds: [],
      creatorId: null,
    };
    brandId = (await makeBrand(db)).id;
    const c = await makeCampaign(db, brandId);
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
    for (let k = 0; k < 12; k++) {
      const id = await makeCreator(db, ['manychat', 'link-in-bio', 'facebook-bio-button']);
      await enrol(db, c.id, id, 'ag-' + k);
      for (const placement of ['manychat', 'link-in-bio', 'facebook-bio-button'] as const) {
        const linkId = await makeLink(db, {
          brandId,
          campaignId: c.id,
          creatorId: id,
          placement,
          aaCampaignId: c.aaCampaignId!,
          aaAdgroupId: 'ag-' + k,
          aaCreativeId: KEY[placement],
        });
        const days = new Set(Array.from({ length: 14 }, () => addDays(today, -1 - rnd(100))));
        const daily: (typeof s.linkDailyMetrics.$inferInsert)[] = [];
        for (const day of days) {
          const purchases = rnd(3);
          const r = { clicks: 1 + rnd(40), purchases, salesCents: purchases * (999 + rnd(9000)) };
          rows.push({ who: id, place: KEY[placement], day, ...r });
          daily.push({ linkId, day, ...r });
        }
        await db.insert(s.linkDailyMetrics).values(daily);
      }
      const day = addDays(today, -1 - rnd(60));
      const r = { clicks: 1 + rnd(9), purchases: 1, salesCents: 3999 };
      rows.push({ who: id, place: 'hid', day, ...r });
      await db.insert(s.unsplitDailyMetrics).values({ brandId, campaignId: c.id, creatorId: id, day, ...r });
    }
    const none = { clicks: 5, purchases: 1, salesCents: 1234 };
    rows.push({ who: null, place: 'hid', day: addDays(today, -20), ...none });
    await db
      .insert(s.unsplitDailyMetrics)
      .values({ brandId, campaignId: c.id, creatorId: null, day: addDays(today, -20), ...none });
    for (const r of await db.select({ id: s.creators.id, name: s.creators.name }).from(s.creators)) {
      names.set(r.id, r.name);
    }
  }, 60_000);
  afterAll(async () => {
    await pg.end();
    await closeAppDb();
  });

  const within = (sp: Span) => rows.filter((r) => r.day >= sp.start && r.day <= sp.end);
  const add = (xs: Row[], f: (r: Row) => number) => xs.reduce((a, r) => a + f(r), 0);
  const spans: [string, Span][] = [
    ['last 7 days', presetSpan('last7')],
    ['last 14 days', presetSpan('last14')],
    ['last 30 days', presetSpan('last30')],
    ['this month', presetSpan('thisMonth')],
    ['last month', presetSpan('lastMonth')],
    ['one past day', { start: addDays(today, -20), end: addDays(today, -20) }],
    ['five past days', { start: addDays(today, -28), end: addDays(today, -24) }],
    ['across the cut', { start: addDays(today, -40), end: addDays(today, -10) }],
    ['yesterday', { start: last, end: last }],
    ['100 days', { start: addDays(today, -100), end: last }],
  ];

  it.each(spans)('%s: every figure is those days’ own', async (_name, span) => {
    const d = await getBrandOverview(brandId, { span });
    const o = overviewFor(d);
    const mine = within(span);
    const fin = mine.filter((r) => r.day <= cut);
    const set = mine.filter((r) => r.day > cut);
    expect(d.days).toHaveLength(daysBetween(span.start, span.end) + 1);
    expect(o.settleDays).toBe(d.days.length - d.finalDays);

    expect(o.valueFor('clicks', 'final')).toBe(add(mine, (r) => r.clicks));
    expect(o.valueFor('sales', 'final')).toBeCloseTo(add(fin, (r) => r.salesCents) / 100, 2);
    expect(o.valueFor('sales', 'settling')).toBeCloseTo(add(mine, (r) => r.salesCents) / 100, 2);
    expect(o.valueFor('purchases', 'settling')).toBe(add(mine, (r) => r.purchases));
    expect(o.valueFor('sales', 'projected')).toBeGreaterThanOrEqual(o.valueFor('sales', 'settling') - 0.005);

    // placements: their own, and together the headline
    for (const p of d.placements) {
      const its = mine.filter((r) => r.place === p.id);
      expect([p.id, p.clicks]).toEqual([p.id, add(its, (r) => r.clicks)]);
      expect(p.fin).toBeCloseTo(
        add(
          its.filter((r) => r.day <= cut),
          (r) => r.salesCents,
        ) / 100,
        2,
      );
      expect(p.rep).toBeCloseTo(
        add(
          its.filter((r) => r.day > cut),
          (r) => r.salesCents,
        ) / 100,
        2,
      );
    }
    expect(d.placements.reduce((a, p) => a + p.clicks, 0)).toBe(add(mine, (r) => r.clicks));
    for (const view of ['final', 'settling', 'projected'] as View[]) {
      const all = d.placements.reduce((a, p) => a + o.placeValue(p, view), 0);
      expect(Math.abs(all - o.valueFor('sales', view))).toBeLessThan(0.05);
    }

    // creators: their own clicks, purchases and sales, hidden ones included
    for (const c of d.creators) {
      const id = [...names].find(([, name]) => name === c.n)![0];
      const its = mine.filter((r) => r.who === id);
      expect(o.creator.clicks(c, 'all')).toBe(add(its, (r) => r.clicks));
      expect(o.creator.purchases(c, 'all', 'settling')).toBe(add(its, (r) => r.purchases));
      expect(o.creator.sales(c, 'all', 'settling')).toBeCloseTo(add(its, (r) => r.salesCents) / 100, 2);
      expect(o.creator.sales(c, 'mc', 'final')).toBeCloseTo(
        add(
          its.filter((r) => r.place === 'mc' && r.day <= cut),
          (r) => r.salesCents,
        ) / 100,
        2,
      );
    }
    // the creator with the most sales in these days is on the board
    const best = [...names.keys()]
      .map((id) => ({
        id,
        v: add(
          mine.filter((r) => r.who === id),
          (r) => r.salesCents,
        ),
      }))
      .sort((a, b) => b.v - a.v)[0];
    if (best.v > 0) expect(d.creators.map((c) => c.n)).toContain(names.get(best.id));
    expect(add(set, () => 1) === 0 ? true : !o.allFinal).toBe(true);
  });

  it('compares with the days named, and says nothing when there is nothing to compare', async () => {
    const span = { start: addDays(today, -40), end: addDays(today, -31) };
    const before = { start: addDays(today, -50), end: addDays(today, -41) };
    const clicks = (sp: Span) => add(within(sp), (r) => r.clicks);
    const d = await getBrandOverview(brandId, { span, compare: 'previous' });
    const was = clicks(before);
    expect(d.change.clicks).toBe(was ? Math.round(((clicks(span) - was) / was) * 100) : null);
    expect(d.compareDates).not.toBe('');
    const none = await getBrandOverview(brandId, { span, compare: 'none' });
    expect([none.compareDates, none.change.clicks, none.change.sales]).toEqual(['', null, null]);
    const old = await getBrandOverview(brandId, { span: { start: '2026-01-01', end: '2026-01-31' } });
    expect(old.change.sales).toBeNull();
    expect(overviewFor(old)).toMatchObject({ allFinal: true, sales: { fin: 0, set: 0 } });
  });

  it('reads the same in the Placements and Creators tables as in the overview', async () => {
    const d = await getBrandOverview(brandId);
    const table = await listPlacementTotals(brandId);
    const num = (v: string) => Number(v.replace(/[^\d.]/g, ''));
    expect(table.rows.reduce((a, r) => a + num(r[1]), 0)).toBe(d.series.clicks.reduce((a, x) => a + x, 0));
    expect(table.rows.at(-1)![0]).toBe('Links under 10 clicks');
    const people = await listBrandCreators(brandId);
    const inTable = people.rows.reduce((a, r) => a + num(r[5]), 0);
    expect(people.note).toMatch(/^Not on any creator’s row yet: 5 clicks and \$12\.34 in sales\./);
    expect(inTable + 5).toBe(d.series.clicks.reduce((a, x) => a + x, 0));
  });

  it('Analytics adds up the days themselves, and its weeks carry their own dates', async () => {
    const days = await getTrendDays(brandId);
    const week = presetSpan('last7');
    const sales = days.filter((x) => x.day >= week.start && x.day <= week.end).reduce((a, x) => a + x.sales, 0);
    expect(sales).toBeCloseTo(add(within(week), (r) => r.salesCents) / 100, 2);
    const weekly = await getTrends('weekly', brandId);
    const from = weekly.head.indexOf('From');
    expect(
      weekly.rows.every((r) => /^\d{4}-\d{2}-\d{2}$/.test(r[from]) && daysBetween(r[from], r[from + 1]) === 6),
    ).toBe(true);
  });

  it('has a key for every placement on every creator', async () => {
    const d = await getBrandOverview(brandId);
    for (const c of d.creators) expect(Object.keys(c.clk).sort()).toEqual([...PLACE_KEYS].sort());
  });
});
