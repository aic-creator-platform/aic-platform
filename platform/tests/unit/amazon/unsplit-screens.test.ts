/* The screens count what Amazon reports only as a campaign or creator total (unsplit_daily_metrics): a link under 10
   lifetime clicks reads zero per link, but its clicks are in Amazon's campaign total, so the brand's, campaign's and
   creator's figures add them in, on the creator's own screens too. Per-placement and per-link figures don't (those
   rows belong to no placement); commission on them follows lib/server/money/hidden.ts. The session is stood in for, since
   the data functions need a request. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';
import { addDays } from '@/lib/server/amazon/client';
import { cents } from '@/lib/server/display';
import type { Viewer } from '@/lib/server/viewer';
import { hasDb, testDb } from '../support/db';
import { closeAppDb, enrol, makeBrand, makeCampaign, makeCreator, makeLink, makeUser } from './fixtures';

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
    getViewer: vi.fn(async () => session.viewer),
  };
});

const brandData = await import('@/lib/data/brand');
const adminData = await import('@/lib/data/admin');
const chrome = await import('@/lib/data/chrome');
const creatorData = await import('@/lib/data/creator');
const journey = await import('@/lib/data/journey');

describe.skipIf(!hasDb)('screens with Amazon’s campaign and creator totals', () => {
  const { db, client: pg } = testDb();
  const today = new Date().toISOString().slice(0, 10);
  const recent = addDays(today, -2);
  const final = addDays(today, -20);
  let brandId = '';
  let campaignId = '';
  let shown = '';
  const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);

  beforeAll(async () => {
    session.viewer = {
      userId: await makeUser(db, 'admin'),
      sessionId: 'session-test',
      role: 'admin',
      name: 'Admin',
      email: 'admin@test.example',
      image: null,
      brandIds: [],
      creatorId: null,
    };
    const b = await makeBrand(db);
    brandId = b.id;
    const c = await makeCampaign(db, brandId);
    campaignId = c.id;
    shown = await makeCreator(db, ['manychat']);
    const hidden = await makeCreator(db, ['link-in-bio']);
    await enrol(db, campaignId, shown, 'ag-shown');
    await enrol(db, campaignId, hidden, 'ag-hidden');
    const link = await makeLink(db, {
      brandId,
      campaignId,
      creatorId: shown,
      placement: 'manychat',
      aaCampaignId: c.aaCampaignId,
      aaAdgroupId: 'ag-shown',
      aaCreativeId: 'mc',
    });
    await db.insert(s.linkDailyMetrics).values([
      { linkId: link, day: recent, clicks: 14, detailPageViews: 6 },
      { linkId: link, day: final, clicks: 10, purchases: 1, salesCents: 2000 },
    ]);
  });
  afterAll(async () => {
    await pg.end();
    await closeAppDb();
  });

  /** the global (every brand) figures, before and after this brand's unsplit rows */
  async function globals() {
    const o = await adminData.getAdminOverview();
    const t = await adminData.getTrends('monthly');
    return {
      clicks: o.clicks,
      sales: Math.round(o.sales * 100),
      trendClicks: sum(t.rows.map((r) => Number(String(r[2]).replace(/,/g, '')))),
    };
  }
  let before: Awaited<ReturnType<typeof globals>>;

  it('adds the unsplit rows to the brand, campaign and creator figures', async () => {
    before = await globals();
    await db.insert(s.unsplitDailyMetrics).values([
      // the shown creator's ad group holds 6 more clicks than their link
      { brandId, campaignId, creatorId: shown, day: recent, clicks: 6 },
      // the campaign holds more again: the hidden creator's clicks, and a sale
      { brandId, campaignId, creatorId: null, day: recent, clicks: 5 },
      { brandId, campaignId, creatorId: null, day: final, clicks: 3, purchases: 1, salesCents: 1500 },
    ]);

    const o = await brandData.getBrandOverview(brandId);
    expect(sum(o.series.clicks)).toBe(38);
    expect(sum(o.series.purchases)).toBe(2);
    expect(sum(o.series.sales)).toBeCloseTo(35, 2);
    // placements: each link's own figures, then a last row for the rest, so they add up to the total
    expect(o.placements.map((p) => [p.id, p.clicks])).toEqual([
      ['mc', 24],
      ['lib', 0],
      ['fb', 0],
      ['hid', 14],
    ]);

    const camps = await brandData.listCampaigns(brandId);
    expect(camps.rows[0][3]).toBe(cents(3500));
    const details = await brandData.listCampaignDetails(brandId);
    expect(details[0].sales.final).toBeCloseTo(35, 2);

    const creators = await brandData.listBrandCreators(brandId);
    const row = creators.rows.find((r) => r[4] === 'ManyChat')!;
    expect(row[5]).toBe('30');
    const inCampaign = await brandData.listCampaignCreators(campaignId);
    expect(inCampaign.rows[0][3]).toBe('30');

    // per placement and per link: the links' figures, unchanged
    const links = await brandData.listBrandTrackingLinks(brandId);
    expect(links.rows.map((r) => r[4])).toEqual(['24']);
  });

  it('adds them to the admin screens too', async () => {
    const brands = await adminData.listBrands();
    expect(brands.rows.find((r) => r[7] === brandId)?.[5]).toBe(cents(3500));
    const all = await adminData.listAllCampaigns();
    expect(all.rows.find((r) => r[8] === campaignId)?.[5]).toBe(cents(3500));
    const creator = await adminData.getAdminCreator(shown);
    expect(creator?.stats.clicks).toBe(30);

    const after = await globals();
    expect(after.clicks - before.clicks).toBe(14);
    expect(after.sales - before.sales).toBe(1500);
    expect(after.trendClicks - before.trendClicks).toBe(14);

    // and the rest still run with the view
    await adminData.listCreators();
    await adminData.listCohorts();
    await chrome.getAdminChrome();
    await chrome.getBrandChrome(brandId);
  });

  it('shows a creator the sale Amazon reports for them but not for one link', async () => {
    const c = await makeCampaign(db, brandId);
    const creatorId = await makeCreator(db, ['manychat', 'link-in-bio']);
    const other = await makeCreator(db, ['manychat']);
    await enrol(db, c.id, creatorId, 'ag-sale');
    await enrol(db, c.id, other, 'ag-other');
    await db.insert(s.commissionRules).values({
      brandId,
      campaignId: c.id,
      creatorId,
      effectiveFrom: '2026-01-01',
      rateManychatBps: 8000,
      rateLinkInBioBps: 10000,
    });
    // both links are under 10 clicks, so Amazon shows zeros for them
    for (const [placement, aaCreativeId] of [
      ['manychat', 'mc'],
      ['link-in-bio', 'lib'],
    ] as const) {
      const linkId = await makeLink(db, {
        brandId,
        campaignId: c.id,
        creatorId,
        placement,
        aaCampaignId: c.aaCampaignId!,
        aaAdgroupId: 'ag-sale',
        aaCreativeId,
      });
      await db.insert(s.linkDailyMetrics).values({ linkId, day: recent, masked: true });
    }
    const sale = { purchases: 1, totalPurchases: 1, salesCents: 3999, totalSalesCents: 3999 };
    await db.insert(s.unsplitDailyMetrics).values([
      { brandId, campaignId: c.id, creatorId, day: addDays(recent, -1), clicks: 7 },
      { brandId, campaignId: c.id, creatorId, day: recent, clicks: 9, ...sale },
      // someone else's, and the campaign's own: never this creator's
      { brandId, campaignId: c.id, creatorId: other, day: recent, clicks: 4, ...sale },
      { brandId, campaignId: c.id, creatorId: null, day: recent, clicks: 5, ...sale },
    ]);

    const admin = session.viewer!;
    session.viewer = { ...admin, role: 'creator', creatorId };
    try {
      const k = await journey.getCreatorKpis(creatorId);
      expect(k).toMatchObject({ clicks: 16, orders: 1, ordersSettling: 1, sales: 39.99, salesSettling: 39.99 });
      // it could have been either link, so it pays the lower rate (80%) until Amazon says which
      expect(k).toMatchObject({ commission: 31.99, commissionSettling: 31.99, waiting: false });
      expect((await creatorData.getCreatorEarningsSummary(creatorId)).commission).toBe(31.99);
      const earned = await creatorData.getCreatorEarnings(creatorId);
      expect(earned.commission.reduce((t, v) => t + v, 0)).toBeCloseTo(31.99, 2);
      const [camp] = await journey.listCreatorCampaigns(creatorId);
      expect(camp.perf).toMatchObject({ clicks: 16, orders: 1, sales: 39.99, commission: 31.99 });
      // by placement: a last row for what isn't on one link, so the rows add up to the figures above them
      const places = await creatorData.listCreatorPlacementEarnings(creatorId);
      expect(places.at(-1)).toMatchObject({ placement: null, clicks: 16, rate: 80, commission: 31.99 });
      expect(places.reduce((t, p) => t + p.clicks, 0)).toBe(16);

      // Amazon then shows the link: the sync moves the sale onto it, and it is counted once, with its commission
      const [link] = (await creatorData.creatorLinks(creatorId)).filter((l) => l.placement === 'link-in-bio');
      await db.delete(s.unsplitDailyMetrics).where(eq(s.unsplitDailyMetrics.creatorId, creatorId));
      await db
        .update(s.linkDailyMetrics)
        .set({ clicks: 16, masked: false, ...sale })
        .where(eq(s.linkDailyMetrics.linkId, link.id));
      expect(await journey.getCreatorKpis(creatorId)).toMatchObject({
        clicks: 16,
        orders: 1,
        sales: 39.99,
        commission: 39.99,
      });
      expect((await creatorData.listCreatorPlacementEarnings(creatorId)).every((p) => p.placement)).toBe(true);

      // and before 10 clicks in all, the page says why it reads 0
      await db
        .update(s.linkDailyMetrics)
        .set({ clicks: 0, masked: true, purchases: 0, totalPurchases: 0, salesCents: 0, totalSalesCents: 0 })
        .where(eq(s.linkDailyMetrics.linkId, link.id));
      expect(await journey.getCreatorKpis(creatorId)).toMatchObject({ clicks: 0, waiting: true });
    } finally {
      session.viewer = admin;
    }
  });
});
