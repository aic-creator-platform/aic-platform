/* The AIC team's tools added for the scope review: CSV exports from stored figures, editing and ending campaigns,
   renaming and archiving brands, taking access away and giving it back, a creator answering an invite in the app,
   the money settings, the report test email, the subscription test event and the Form week labels. Server
   functions are called with an actor directly (no request needed). */
import { and, eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import type { Viewer } from '@/lib/server/viewer';
import { hasDb, testDb, uid } from './support/db';
import {
  closeAppDb,
  connectBrand,
  enrol,
  makeBrand,
  makeCampaign,
  makeCreator,
  makeLink,
  makeUser,
} from './amazon/fixtures';

const { exportRows } = await import('@/lib/server/exports');
const records = await import('@/lib/server/records');
const access = await import('@/lib/server/access');
const { answerCampaignInvite } = await import('@/lib/server/campaign-invites');
const platform = await import('@/lib/server/platform');
const { sendTestReport } = await import('@/lib/server/reports/jobs');
const { sendTestEvent } = await import('@/lib/server/webhooks');
const { getFormWeeks } = await import('@/lib/data/public');

const viewer = (userId: string, role: Viewer['role'], creatorId: string | null = null): Viewer => ({
  userId,
  sessionId: 'session-' + uid(),
  role,
  name: role + ' ' + userId.slice(0, 4),
  email: role + '-' + uid() + '@test.example',
  image: null,
  brandIds: [],
  creatorId,
});

describe('Form week labels', () => {
  it('names the six Mondays ending with the week that holds yesterday', async () => {
    // Thursday 17 Dec 2026: yesterday is Wed 16 Dec, in the week of Mon 14 Dec
    expect(await getFormWeeks('2026-12-17')).toEqual(['Nov 9', 'Nov 16', 'Nov 23', 'Nov 30', 'Dec 7', 'Dec 14']);
    // a Monday: yesterday is the Sunday before, still last week's
    expect((await getFormWeeks('2026-12-14')).at(-1)).toBe('Dec 7');
  });
});

describe.skipIf(!hasDb)('admin tools', () => {
  const { db, client: pg } = testDb();
  let brandId = '';
  let campaignId = '';
  let creatorId = '';
  let linkId = '';
  let admin: Viewer;
  const today = new Date().toISOString().slice(0, 10);
  const daysBack = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    admin = viewer(await makeUser(db, 'admin'), 'admin');
    const b = await makeBrand(db);
    brandId = b.id;
    await connectBrand(db, brandId);
    const c = await makeCampaign(db, brandId);
    campaignId = c.id;
    creatorId = await makeCreator(db, ['manychat']);
    await enrol(db, campaignId, creatorId, 'ag-' + uid());
    linkId = await makeLink(db, {
      brandId,
      campaignId,
      creatorId,
      placement: 'manychat',
      aaCampaignId: c.aaCampaignId,
      aaAdgroupId: 'ag-x' + uid(),
      aaCreativeId: 'mc',
    });
    await db.insert(s.linkDailyMetrics).values([
      { linkId, day: daysBack(20), clicks: 40, purchases: 2, salesCents: 5000 },
      { linkId, day: daysBack(3), clicks: 10, purchases: 1, salesCents: 1200 },
    ]);
    await db
      .insert(s.unsplitDailyMetrics)
      .values({ brandId, campaignId, creatorId: null, day: daysBack(3), clicks: 7 });
  });
  afterAll(async () => {
    await pg.end();
    await closeAppDb();
  });

  describe('CSV exports', () => {
    it('sales by day: every day of the range, the stored figures, final or settling', async () => {
      const rows = await exportRows({ kind: 'sales-by-day', brandId, from: daysBack(21), to: daysBack(1), today });
      expect(rows[0]).toEqual([
        'Date',
        'Clicks',
        'Detail page views',
        'Add to carts',
        'Purchases',
        'Units sold',
        'Sales',
        'Status',
      ]);
      expect(rows).toHaveLength(22);
      expect(rows.find((r) => r[0] === daysBack(20))).toEqual([daysBack(20), 40, 0, 0, 2, 0, 50, 'Final']);
      // the link's 10 clicks plus the 7 Amazon reports only as the campaign's total
      expect(rows.find((r) => r[0] === daysBack(3))?.slice(1, 2)).toEqual([17]);
      expect(rows.find((r) => r[0] === daysBack(3))?.at(-1)).toBe('Settling');
      expect(rows.find((r) => r[0] === daysBack(10))?.slice(1)).toEqual([0, 0, 0, 0, 0, 0, 'Settling']);
    });

    it('by creator, by placement, links and statements', async () => {
      const byCreator = await exportRows({
        kind: 'sales-by-creator',
        brandId,
        from: daysBack(30),
        to: daysBack(1),
        today,
      });
      expect(byCreator.slice(1).map((r) => [r[0], r[3], r[5], r[6]])).toEqual([
        [expect.stringContaining('Creator'), 50, 50, 12],
        ['Not split by creator', 7, 0, 0],
      ]);
      const byPlacement = await exportRows({
        kind: 'sales-by-placement',
        brandId,
        from: daysBack(30),
        to: daysBack(1),
        today,
      });
      expect(byPlacement.slice(1).map((r) => [r[0], r[1]])).toEqual([
        ['ManyChat', 50],
        ['Not split by placement', 7],
      ]);
      const links = await exportRows({ kind: 'tracking-links', brandId, from: daysBack(30), to: daysBack(1), today });
      expect(links[1].slice(3, 8)).toEqual([expect.stringContaining('amazon.com'), 50, 3, 50, 12]);
      const all = await exportRows({ kind: 'sales-by-day', brandId: null, from: daysBack(3), to: daysBack(3), today });
      expect(Number(all[1][1])).toBeGreaterThanOrEqual(17);
      const st = await exportRows({ kind: 'statements', brandId, from: daysBack(30), to: daysBack(1), today });
      expect(st[0][0]).toBe('Month');
    });
  });

  describe('campaigns', () => {
    it('edits the details and brief, but won’t swap the product once links exist', async () => {
      await records.updateCampaign(admin, campaignId, {
        name: 'Winter glow',
        productName: 'Vitamin C serum',
        productLine: 'Serums',
        product: '',
        image: 'https://m.media-amazon.com/images/I/71abc.jpg',
        startsOn: '2026-01-01',
        endsOn: null,
        brief: 'Show the morning routine.',
        dos: ['- Show the label', '', '* Say the price'],
        donts: ['Don’t compare brands'],
        deliverables: ['2 Reels a week'],
      });
      const [c] = await db.select().from(s.campaigns).where(eq(s.campaigns.id, campaignId));
      expect(c).toMatchObject({
        name: 'Winter glow',
        productName: 'Vitamin C serum',
        productImageKey: 'https://m.media-amazon.com/images/I/71abc.jpg',
        dos: ['Show the label', 'Say the price'],
        deliverables: ['2 Reels a week'],
      });
      await expect(
        records.updateCampaign(admin, campaignId, {
          name: 'Winter glow',
          productName: '',
          productLine: '',
          product: 'B0ZZZZZZZZ',
          image: '',
          startsOn: '2026-01-01',
          endsOn: null,
          brief: '',
          dos: [],
          donts: [],
          deliverables: [],
        }),
      ).rejects.toThrow(/already have links/);
      await expect(
        records.updateCampaign(admin, campaignId, {
          name: 'x',
          productName: '',
          productLine: '',
          product: '',
          image: 'https://evil.example/pic.jpg',
          startsOn: '2026-01-01',
          endsOn: null,
          brief: '',
          dos: [],
          donts: [],
          deliverables: [],
        }),
      ).rejects.toThrow(/image’s own link/);
    });

    it('ends today, archives and reopens, each audited', async () => {
      await records.setCampaignState(admin, campaignId, 'end', today);
      expect((await db.select().from(s.campaigns).where(eq(s.campaigns.id, campaignId)))[0].endsOn).toBe(today);
      await records.setCampaignState(admin, campaignId, 'archive', today);
      expect((await db.select().from(s.campaigns).where(eq(s.campaigns.id, campaignId)))[0].status).toBe('archived');
      await records.setCampaignState(admin, campaignId, 'reopen', today);
      expect((await db.select().from(s.campaigns).where(eq(s.campaigns.id, campaignId)))[0].status).toBe('active');
      const audits = await db
        .select({ action: s.auditLog.action })
        .from(s.auditLog)
        .where(and(eq(s.auditLog.entityId, campaignId), like(s.auditLog.action, 'campaign.%')));
      expect(audits.map((a) => a.action)).toEqual(
        expect.arrayContaining(['campaign.update', 'campaign.end', 'campaign.archive', 'campaign.reopen']),
      );
    });
  });

  describe('brands', () => {
    it('renames, archives and restores', async () => {
      const b = await makeBrand(db);
      await records.updateBrand(admin, b.id, { name: 'Serene Herb Co', initials: 'sh' });
      expect((await db.select().from(s.brands).where(eq(s.brands.id, b.id)))[0]).toMatchObject({
        name: 'Serene Herb Co',
        initials: 'SH',
      });
      await records.setBrandArchived(admin, b.id, true);
      expect((await db.select().from(s.brands).where(eq(s.brands.id, b.id)))[0].archivedAt).not.toBeNull();
      await records.setBrandArchived(admin, b.id, false);
      expect((await db.select().from(s.brands).where(eq(s.brands.id, b.id)))[0].archivedAt).toBeNull();
    });
  });

  describe('access', () => {
    it('deactivates a user (signing them out), never yourself, and reactivates', async () => {
      const someone = await makeUser(db, 'brand', brandId);
      await db
        .insert(s.sessions)
        .values({ userId: someone, token: 't-' + uid() + uid(), expiresAt: new Date(Date.now() + 3600_000) });
      await access.setUserActive(admin, someone, false);
      const [u] = await db.select().from(s.users).where(eq(s.users.id, someone));
      expect(u.deactivatedAt).not.toBeNull();
      expect(await db.select().from(s.sessions).where(eq(s.sessions.userId, someone))).toHaveLength(0);
      await access.setUserActive(admin, someone, true);
      expect((await db.select().from(s.users).where(eq(s.users.id, someone)))[0].deactivatedAt).toBeNull();
      await expect(access.setUserActive(admin, admin.userId, false)).rejects.toThrow(/your own account/);
    });

    it('lets a brand’s owner remove a teammate; a member can’t; no other brand deactivates them', async () => {
      const owner = await makeUser(db, 'brand');
      const member = await makeUser(db, 'brand');
      await db.insert(s.brandMembers).values([
        { brandId, userId: owner, role: 'owner' },
        { brandId, userId: member, role: 'member' },
      ]);
      await expect(access.removeTeammate(viewer(member, 'brand'), brandId, owner)).rejects.toThrow(/owner/);
      await access.removeTeammate(viewer(owner, 'brand'), brandId, member);
      expect(
        await db
          .select()
          .from(s.brandMembers)
          .where(and(eq(s.brandMembers.brandId, brandId), eq(s.brandMembers.userId, member))),
      ).toHaveLength(0);
      expect((await db.select().from(s.users).where(eq(s.users.id, member)))[0].deactivatedAt).not.toBeNull();
    });

    it('marks a creator inactive and back; takes a creator off a campaign, ending their links', async () => {
      await access.setCreatorActive(admin, creatorId, false);
      expect((await db.select().from(s.creators).where(eq(s.creators.id, creatorId)))[0].status).toBe('inactive');
      await access.setCreatorActive(admin, creatorId, true);
      expect((await db.select().from(s.creators).where(eq(s.creators.id, creatorId)))[0].status).toBe('active');
      await access.removeFromCampaign(admin, campaignId, creatorId);
      const [cc] = await db
        .select()
        .from(s.campaignCreators)
        .where(and(eq(s.campaignCreators.campaignId, campaignId), eq(s.campaignCreators.creatorId, creatorId)));
      expect(cc.status).toBe('removed');
      expect((await db.select().from(s.trackingLinks).where(eq(s.trackingLinks.id, linkId)))[0].endedAt).not.toBeNull();
      await expect(access.removeFromCampaign(admin, campaignId, creatorId)).rejects.toThrow(/isn’t on this campaign/);
    });
  });

  describe('a creator answering an invite in the app', () => {
    it('accepts one open invite, declines another, and a second answer is refused', async () => {
      const userId = await makeUser(db, 'creator');
      const cid = await makeCreator(db, ['link-in-bio']);
      await db.update(s.creators).set({ userId }).where(eq(s.creators.id, cid));
      const c2 = await makeCampaign(db, brandId);
      await enrol(db, campaignId, cid, 'inv-a-' + uid(), 'invited');
      await enrol(db, c2.id, cid, 'inv-b-' + uid(), 'invited');
      const me = viewer(userId, 'creator', cid);
      await answerCampaignInvite(me, campaignId, 'accept');
      await answerCampaignInvite(me, c2.id, 'decline');
      const rows = await db.select().from(s.campaignCreators).where(eq(s.campaignCreators.creatorId, cid));
      expect(Object.fromEntries(rows.map((r) => [r.campaignId, r.status]))).toEqual({
        [campaignId]: 'active',
        [c2.id]: 'declined',
      });
      await expect(answerCampaignInvite(me, c2.id, 'accept')).rejects.toThrow(/no longer open/);
    });
  });

  describe('settings, test email and test event', () => {
    it('saves the money settings and works out open statements again', async () => {
      const before = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(s.jobs)
        .where(like(s.jobs.kind, 'statements.%'));
      await platform.saveMoneySettings(admin, { base: 'total', lockAfterDays: 10, timezone: 'America/Los_Angeles' });
      const [row] = await db.select().from(s.platformSettings).where(eq(s.platformSettings.key, 'money'));
      expect(row.value).toEqual({ base: 'total', lockAfterDays: 10, timezone: 'America/Los_Angeles' });
      const after = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(s.jobs)
        .where(like(s.jobs.kind, 'statements.%'));
      expect(after[0].n).toBeGreaterThan(before[0].n);
      await db.delete(s.platformSettings).where(eq(s.platformSettings.key, 'money'));
    });

    it('emails a test report to the person asking', async () => {
      const before = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(s.jobs)
        .where(eq(s.jobs.kind, 'email.send'));
      await sendTestReport('weekly', brandId, 'tester@test.example');
      const after = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(s.jobs)
        .where(eq(s.jobs.kind, 'email.send'));
      expect(after[0].n).toBe(before[0].n + 1);
    });

    it('says to save an endpoint before a test event', async () => {
      expect(await sendTestEvent()).toBe('Save an endpoint URL first.');
    });
  });
});
