/* The report figures from the database (lib/server/reports/data.ts) and the screens' scoped functions
   (lib/data/reports.ts): week and month boundaries, final against settling, top creators, and who may see which
   brand. The session is stood in for, since the data functions need a request. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';
import { db } from '@/lib/server/db';
import type { Viewer } from '@/lib/server/viewer';
import { hasDb } from '../support/db';
import { addRecipient, closeDb, makeUser, makeWorld, sale, type World } from './fixtures';

const session = vi.hoisted(() => ({ viewer: null as Viewer | null }));

vi.mock('@/lib/server/viewer', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/server/viewer')>();
  return {
    ...mod,
    requireActor: vi.fn(async (...roles: string[]) => {
      if (!session.viewer) throw new mod.ActionError('Your session has ended. Sign in again.', 'unauthenticated');
      if (roles.length && !roles.includes(session.viewer.role))
        throw new mod.ActionError("You don't have access to that.", 'forbidden');
      return session.viewer;
    }),
    activeBrandId: vi.fn(async (v: Viewer) => v.brandIds[0] ?? null),
  };
});

const { weeklyReportData, monthlyReportData, brandReportData, reportClock } = await import('@/lib/server/reports/data');
const reports = await import('@/lib/data/reports');
const { parsePeriod } = await import('@/lib/server/reports/periods');

describe.skipIf(!hasDb)('report figures', () => {
  let a: World;
  let b: World;
  afterAll(closeDb);

  beforeAll(async () => {
    a = await makeWorld({ names: ['Imani Brooks', 'Sadie Quinn', 'Marcus Webb'] });
    b = await makeWorld({ names: ['Other Brand Creator'] });
    const [imani, sadie, marcus] = a.creators;
    // the week of Nov 16 to 22 and its edges (Nov 18 and 19 below fall in it too)
    await sale(imani.links.manychat, '2026-11-15', 99_00); // the week before
    await sale(imani.links.manychat, '2026-11-16', 100_00, 20);
    await sale(sadie.links['link-in-bio'], '2026-11-22', 250_00, 5);
    await sale(marcus.links['facebook-bio-button'], '2026-11-23', 40_00); // after the week
    await sale(imani.links.manychat, '2026-12-06', 7_00);
    await sale(imani.links.manychat, '2026-12-07', 1_000_00); // today: never counted
    // November's edges for the monthly report
    await sale(sadie.links.manychat, '2026-10-31', 55_00);
    await sale(marcus.links.manychat, '2026-11-18', 30_00);
    await sale(marcus.links.manychat, '2026-11-19', 600_00);
    await sale(sadie.links.manychat, '2026-11-30', 12_00);
    await sale(imani.links['link-in-bio'], '2026-12-01', 77_00);
    // the other brand's sales must never show
    await sale(b.creators[0].links.manychat, '2026-11-20', 5_000_00);
    await sale(b.creators[0].links.manychat, '2026-11-25', 5_000_00);
  });

  it('weekly: the week sent on Monday Dec 7 is Nov 16 to 22, all final; what came after is settling', async () => {
    const r = await weeklyReportData(a.brandId, await reportClock({ today: '2026-12-07' }));
    expect(r.week).toEqual({ from: 'Nov 16', to: 'Nov 22' });
    expect(r.final).toBe(100 + 30 + 600 + 250);
    expect(r.sinceDays).toEqual([]);
    expect(r.sinceFinal).toBe(0);
    // Nov 23 to Dec 6: Nov 23, Nov 30, Dec 1 and Dec 6; never today
    expect(r.settling).toBe(40 + 12 + 77 + 7);
    expect(r.settlingDays).toEqual({ from: 'Nov 23', to: 'Dec 6' });
    expect(r.places.map((p) => [p.placement, p.clicks, p.sales])).toEqual([
      ['manychat', 40, 730],
      ['manychat-growth', 0, 0],
      ['link-in-bio', 5, 250],
      ['facebook-bio-button', 0, 0],
    ]);
    expect(r.top).toEqual({ name: 'Marcus Webb', sales: 630 });
    expect(r.brand).toBe(a.name);
  });

  it('weekly: two days later the same week is reported, and the two days since are final', async () => {
    const r = await weeklyReportData(a.brandId, await reportClock({ today: '2026-12-09' }));
    expect(r.week.from).toBe('Nov 16');
    expect(r.sinceDays).toEqual(['Nov 23', 'Nov 24']);
    expect(r.sinceFinal).toBe(40);
    expect(r.settlingDays.from).toBe('Nov 25');
  });

  it('monthly: sent Dec 3, November is final through Nov 18 and settling from Nov 19', async () => {
    const r = await monthlyReportData(a.brandId, await reportClock({ today: '2026-12-03' }));
    expect(r.month).toBe('November');
    // final: Nov 15, 16, 18 (Oct 31 is another month)
    expect(r.final).toBe(99 + 100 + 30);
    // settling: Nov 19, 22, 23, 30 (Dec 1 is another month)
    expect(r.settling).toBe(600 + 250 + 40 + 12);
    expect(r.settlingFrom).toBe('Nov 19');
    const mc = r.places.find((p) => p.placement === 'manychat')!;
    expect(mc).toMatchObject({ sales: 99 + 100 + 30, settling: 600 + 12 });
    expect(r.top).toEqual([
      { name: 'Marcus Webb', sales: 670 },
      { name: 'Sadie Quinn', sales: 262 },
      { name: 'Imani Brooks', sales: 199 },
    ]);
  });

  it('monthly: once the whole month is past its window, nothing is settling', async () => {
    const r = await monthlyReportData(a.brandId, await reportClock({ today: '2026-12-20' }), parsePeriod('2026-11')!);
    expect(r.settling).toBe(0);
    expect(r.final).toBe(99 + 100 + 30 + 600 + 250 + 40 + 12);
  });

  it('the printable report splits each day into final and settling and counts the active creators', async () => {
    const clock = await reportClock({ today: '2026-12-03' });
    const r = await brandReportData(a.brandId, parsePeriod('2026-11')!, clock);
    expect(r.series).toHaveLength(30);
    expect(r.series[17]).toEqual({ label: 'Nov 18', final: 30, settling: 0 });
    expect(r.series[18]).toEqual({ label: 'Nov 19', final: 0, settling: 600 });
    expect(r.kpis.salesFinal).toBe(229);
    expect(r.kpis.salesSettling).toBe(902);
    expect(r.kpis.activeCreators).toBe(3);
    expect(r.statusNote).toBe('Final through Nov 18; sales from Nov 19 are still settling.');
    expect(r.creators[0].name).toBe('Marcus Webb');
  });

  it('scopes the screens: a brand user sees only their own brand, an admin any', async () => {
    const brandUser = { ...(await makeUser('brand')), brandIds: [a.brandId] };
    session.viewer = brandUser;
    await expect(reports.getWeeklyReport(b.brandId)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(reports.getMonthlyReport(b.slug)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(reports.listReportRecipients(b.brandId)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(reports.getBrandReport(b.brandId, '2026-11')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(reports.listReportHistory(b.brandId)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(reports.listReportHistory('all')).rejects.toMatchObject({ code: 'forbidden' });
    expect((await reports.getMonthlyReport(a.slug)).brand).toBe(a.name);
    // no brand named: the one they have open
    expect((await reports.getWeeklyReport('')).brand).toBe(a.name);

    session.viewer = await makeUser('creator');
    await expect(reports.getWeeklyReport(a.brandId)).rejects.toMatchObject({ code: 'forbidden' });

    session.viewer = await makeUser('admin');
    expect((await reports.getBrandReport(b.slug, '2026-11')).brand).toBe(b.name);
    expect((await reports.getBrandReport(b.slug, 'not-a-period')).kind).toBe('Monthly');
    await expect(reports.getWeeklyReport('no-such-brand')).rejects.toMatchObject({ code: 'not-found' });
    session.viewer = null;
  });

  it('lists recipients with the name of the person when the address has an account', async () => {
    const person = await makeUser('brand', 'Nathan Ellery');
    await addRecipient(a.brandId, person.email);
    await addRecipient(a.brandId, 'outside@agency.example');
    session.viewer = await makeUser('admin');
    const t = await reports.listReportRecipients(a.brandId);
    expect(t.head).toEqual(['Name', 'Email']);
    expect(t.rows).toEqual([
      ['Nathan Ellery', person.email],
      ['outside@agency.example', 'outside@agency.example'],
    ]);
    session.viewer = null;
  });

  it('lists the periods newest first', () => {
    const ps = reports.listReportPeriods();
    expect(ps[0].kind).toBe('Monthly');
    expect(ps).toHaveLength(12);
    expect(ps.filter((p) => p.kind === 'Weekly')).toHaveLength(8);
  });

  it('never counts rows from unmatched tags or other brands', async () => {
    await db()
      .insert(s.unmatchedDailyMetrics)
      .values({ brandId: a.brandId, day: '2026-11-17', tagKey: 'x', salesCents: 9_999_00 });
    const r = await weeklyReportData(a.brandId, await reportClock({ today: '2026-12-07' }));
    expect(r.final).toBe(100 + 30 + 600 + 250);
  });
});
