/* People joining, leaving and coming back, each written from a way it used to go wrong (the review of 18 Dec): a
   creator taken off a campaign and invited back got no links, an invite showed another campaign's rates, a retainer
   moved when an old email was opened, a teammate taken off a brand could never return, a brand saw creators' emails. */
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';
import { landingFor } from '@/lib/auth';
import { db } from '@/lib/server/db';
import { removeFromCampaign, removeTeammate, setCreatorActive, setUserActive } from '@/lib/server/access';
import { approveApplication } from '@/lib/server/applications';
import { ensureLinks } from '@/lib/server/amazon/links';
import { mockClient } from '@/lib/server/amazon/mock';
import { acceptCampaignInvite, answerCampaignInvite, inviteCreatorsToCampaign } from '@/lib/server/campaign-invites';
import { saveRule } from '@/lib/server/commissions';
import { createInviteLink, joinWithLink } from '@/lib/server/invite-links';
import { loadRuleBook } from '@/lib/server/money/rules';
import { createCampaign } from '@/lib/server/records';
import { findBrand, inviteUser, withdrawInvite } from '@/lib/server/team';
import type { Viewer } from '@/lib/server/viewer';
import { hasDb, uid } from './support/db';
import { connectBrand } from './amazon/fixtures';
import { closeDb, makeUser, makeWorld, type World } from './money/fixtures';
import { timeValue } from '@/components/table/spec';

const session = vi.hoisted(() => ({ viewer: null as Viewer | null }));
vi.mock('@/lib/server/viewer', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/server/viewer')>();
  return { ...mod, requireActor: vi.fn(async () => session.viewer), getViewer: vi.fn(async () => session.viewer) };
});
const { getCampaignInviteView } = await import('@/lib/data/invites');
const { listBrandActivity } = await import('@/lib/data/audit');
const { listCampaignInvites, listMissingLinks } = await import('@/lib/data/admin');

const terms = (pct: number, retainer = 0) => ({
  rates: { manychat: pct * 100, linkInBio: pct * 100, fbBio: pct * 100, growth: pct * 100 },
  retainerCents: retainer * 100,
  message: null,
});

describe('where sign-in goes', () => {
  it.each([
    '/.//evil.example',
    '/x/..//evil.example',
    '//evil.example',
    '/\\evil.example',
    '/creator/..//evil.example',
  ])('%s never leaves the site', (next) => expect(landingFor('creator', next)).toBe('/creator'));
  it('still goes to a page of their own', () => {
    expect(landingFor('creator', '/creator/links?x=1#y')).toBe('/creator/links?x=1#y');
  });
});

describe('sorting what a cell says about time', () => {
  const now = Date.UTC(2026, 11, 18, 12);
  const sorted = (xs: string[]) => [...xs].sort((a, b) => timeValue(a, now)! - timeValue(b, now)!);
  it('puts waits, ages and dates in order', () => {
    expect(sorted(['12 days', '2 days', '1 day', 'Today'])).toEqual(['Today', '1 day', '2 days', '12 days']);
    expect(sorted(['4 min ago', 'Never', '2 hours ago', 'Dec 2'])).toEqual([
      'Never',
      'Dec 2',
      '2 hours ago',
      '4 min ago',
    ]);
    expect(sorted(['Jan 5', 'Dec 17', 'Dec 2'])).toEqual(['Dec 2', 'Dec 17', 'Jan 5']);
    expect(timeValue('Winter glow')).toBeNull();
  });
});

describe.skipIf(!hasDb)('people', () => {
  let admin: Viewer;
  beforeAll(async () => {
    admin = await makeUser('admin', 'Ada');
    session.viewer = admin;
  });
  afterAll(closeDb);

  const asCreator = (w: World, i = 0): Viewer => ({
    ...admin,
    userId: w.creators[i].userId,
    role: 'creator',
    creatorId: w.creators[i].id,
  });
  const enrolment = async (w: World, i = 0) =>
    (
      await db()
        .select()
        .from(s.campaignCreators)
        .where(and(eq(s.campaignCreators.campaignId, w.campaignId), eq(s.campaignCreators.creatorId, w.creators[i].id)))
    )[0];
  const openInvites = (w: World) =>
    db()
      .select()
      .from(s.invites)
      .where(and(eq(s.invites.campaignId, w.campaignId), isNull(s.invites.acceptedAt), isNull(s.invites.revokedAt)));

  it('gives a creator who was taken off a campaign and invited back their own links again', async () => {
    const w = await makeWorld();
    await connectBrand(db() as never, w.brandId);
    const c = w.creators[0];
    await db()
      .update(s.campaigns)
      .set({ productUrl: 'https://www.amazon.com/dp/B000TEST00' })
      .where(eq(s.campaigns.id, w.campaignId));
    await db()
      .insert(s.creatorPlacements)
      .values([{ creatorId: c.id, placement: 'link-in-bio' }]);
    // their link's tag is the enrolment's, as the app makes it
    const en = await enrolment(w);
    const [camp] = await db().select().from(s.campaigns).where(eq(s.campaigns.id, w.campaignId));
    await db()
      .update(s.trackingLinks)
      .set({ aaAdgroupId: en.aaAdgroupId, aaCampaignId: camp.aaCampaignId })
      .where(eq(s.trackingLinks.creatorId, c.id));
    const live = async () =>
      (await db().select().from(s.trackingLinks).where(eq(s.trackingLinks.creatorId, c.id)))
        .filter((l) => !l.endedAt)
        .map((l) => l.placement);

    await removeFromCampaign(admin, w.campaignId, c.id);
    expect(await live()).toEqual([]);
    await inviteCreatorsToCampaign(admin, w.campaignId, [c.id], terms(20));
    await answerCampaignInvite(asCreator(w), w.campaignId, 'accept');
    const r = await ensureLinks(db(), w.campaignId, c.id, { client: mockClient() });
    expect(r.status).toBe('ready');
    expect(await live()).toEqual(['link-in-bio']);
  });

  it('closes an open invite on removal, and an open invite link doesn’t undo it', async () => {
    const w = await makeWorld({ enrol: false });
    const me = asCreator(w);
    await inviteCreatorsToCampaign(admin, w.campaignId, [w.creators[0].id], terms(20));
    const { token } = await freshToken(w);
    await removeFromCampaign(admin, w.campaignId, w.creators[0].id);
    await expect(acceptCampaignInvite(me, token)).rejects.toThrow(/no longer open/);
    const link = await createInviteLink(admin, w.campaignId, {
      cap: 5,
      expiresAt: new Date(Date.now() + 86_400_000),
      template: 'x',
      ...terms(10),
    } as never);
    await expect(joinWithLink(me, tokenOf(link.url))).rejects.toThrow(/no longer on this campaign/);
    expect((await enrolment(w)).status).toBe('removed');
  });

  /** an emailed invite's token, by making one the same way (the stored one is only a hash) */
  async function freshToken(w: World): Promise<{ token: string }> {
    const { createInvite } = await import('@/lib/server/invites');
    return db().transaction((tx) =>
      createInvite(tx, {
        kind: 'creator',
        email: 'x-' + uid() + '@test.example',
        creatorId: w.creators[0].id,
        campaignId: w.campaignId,
        createdBy: admin.userId,
      }),
    );
  }
  const tokenOf = (url: string) => new URL(url, 'http://x').searchParams.get('l')!;

  it('a link at 0% neither gets made nor takes away the rates a creator was already offered', async () => {
    const w = await makeWorld({ enrol: false });
    const c = w.creators[0];
    const link = (pct: number, retainer = 0) =>
      createInviteLink(admin, w.campaignId, {
        cap: 5,
        expiresAt: new Date(Date.now() + 86_400_000),
        template: 'x',
        ...terms(pct, retainer),
      } as never);
    await expect(link(0)).rejects.toThrow(/would pay nothing/);
    await inviteCreatorsToCampaign(admin, w.campaignId, [c.id], terms(80));
    // one made before that was refused
    const old = await link(10);
    await db()
      .update(s.inviteLinks)
      .set({ rateManychatBps: 0, rateLinkInBioBps: 0, rateFbBioBps: 0, rateManychatGrowthBps: 0 })
      .where(eq(s.inviteLinks.id, old.id));
    await joinWithLink(asCreator(w), tokenOf(old.url));
    const [rule] = await db()
      .select()
      .from(s.commissionRules)
      .where(and(eq(s.commissionRules.campaignId, w.campaignId), eq(s.commissionRules.creatorId, c.id)));
    expect([rule.rateManychatBps, rule.rateLinkInBioBps, rule.rateFbBioBps, rule.rateManychatGrowthBps]).toEqual([
      8000, 8000, 8000, 8000,
    ]);
    expect((await link(0, 500)).retainer).toBe(500);
  });

  it('keeps the day someone joined when they open an older invite email', async () => {
    const w = await makeWorld(); // active since 2020
    const { token } = await freshToken(w);
    const before = (await enrolment(w)).joinedAt;
    await acceptCampaignInvite(asCreator(w), token);
    expect((await enrolment(w)).joinedAt).toEqual(before);
    await expect(acceptCampaignInvite(asCreator(w), token)).rejects.toThrow(/no longer open/);
  });

  it.each([
    ['an archived campaign', { status: 'archived' as const }],
    ['an ended campaign', { endsOn: '2021-01-01' }],
  ])('takes nobody into %s', async (_n, set) => {
    const w = await makeWorld({ enrol: false });
    await inviteCreatorsToCampaign(admin, w.campaignId, [w.creators[0].id], terms(20));
    const { token } = await freshToken(w);
    await db().update(s.campaigns).set(set).where(eq(s.campaigns.id, w.campaignId));
    await expect(acceptCampaignInvite(asCreator(w), token)).rejects.toThrow(/closed|ended/);
    await expect(answerCampaignInvite(asCreator(w), w.campaignId, 'accept')).rejects.toThrow(/closed|ended/);
    expect(await getCampaignInviteView(token)).toBeNull();
    expect((await enrolment(w)).status).toBe('invited');
    await expect(inviteCreatorsToCampaign(admin, w.campaignId, [w.creators[0].id], terms(1))).rejects.toThrow(
      /isn’t open/,
    );
  });

  it('shows the terms offered for this campaign, not a later invite’s to another one', async () => {
    const w = await makeWorld({ enrol: false });
    const c = w.creators[0];
    await inviteCreatorsToCampaign(admin, w.campaignId, [c.id], terms(10));
    const { token } = await freshToken(w);
    const { addCampaign } = await import('./money/fixtures');
    const other = await addCampaign(w.brandId);
    await inviteCreatorsToCampaign(admin, other, [c.id], terms(20, 500));
    const view = (await getCampaignInviteView(token))!;
    expect(view.inv.rates.manychat).toBe(10);
    expect(view.brief.retainer).toBe(0);
  });

  it('says how many invites really went, and lists who hasn’t answered until it is withdrawn', async () => {
    const w = await makeWorld({ creators: 2, enrol: false });
    const [a, b] = w.creators;
    const { enrol } = await import('./money/fixtures');
    await enrol(w.campaignId, a.id);
    expect(await inviteCreatorsToCampaign(admin, w.campaignId, [a.id, b.id], terms(5))).toEqual({
      sent: 1,
      skipped: 1,
    });
    const list = await listCampaignInvites(w.campaignId);
    expect(list.rows.map((r) => [r[0], r[4]])).toEqual([[b.name, 'Waiting']]);
    await withdrawInvite(admin, list.rows[0][5]);
    expect(await openInvites(w)).toHaveLength(0);
    expect((await listCampaignInvites(w.campaignId)).rows).toHaveLength(0);
    expect(await enrolment(w, 1)).toBeUndefined();
    await expect(answerCampaignInvite(asCreator(w, 1), w.campaignId, 'accept')).rejects.toThrow(/no longer open/);
  });

  it('only lets a brand withdraw its own team’s invites', async () => {
    const w = await makeWorld();
    const other = await makeWorld();
    const { createInvite } = await import('@/lib/server/invites');
    const inv = await db().transaction((tx) =>
      createInvite(tx, { kind: 'brand-user', email: uid() + '@t.example', brandId: w.brandId, createdBy: null }),
    );
    const brandUser: Viewer = { ...(await makeUser('brand')), brandIds: [other.brandId] };
    await expect(withdrawInvite(brandUser, inv.id)).rejects.toThrow(/access|brand/i);
    await withdrawInvite({ ...brandUser, brandIds: [w.brandId] }, inv.id);
  });

  it('names what is holding a creator’s links up', async () => {
    const w = await makeWorld({ creators: 2 });
    const why = async () => Object.fromEntries((await listMissingLinks(w.campaignId)).map((m) => [m.name, m.why]));
    expect((await why())[w.creators[0].name]).toMatch(/hasn’t chosen their placements/);
    await db().insert(s.creatorPlacements).values({ creatorId: w.creators[0].id, placement: 'link-in-bio' });
    expect(Object.keys(await why())).toEqual([w.creators[1].name]); // the first has a link for it
    await db()
      .update(s.trackingLinks)
      .set({ endedAt: new Date() })
      .where(eq(s.trackingLinks.creatorId, w.creators[0].id));
    expect((await why())[w.creators[0].name]).toMatch(/no Amazon product/);
  });

  it('puts a teammate who was taken off back on the team, and off the reports while they’re gone', async () => {
    const w = await makeWorld();
    const mate = await makeUser('brand', 'Mate');
    const [brand] = await db().select().from(s.brands).where(eq(s.brands.id, w.brandId));
    await db().insert(s.brandMembers).values({ brandId: w.brandId, userId: mate.userId, role: 'member' });
    await db().insert(s.reportRecipients).values({ brandId: w.brandId, email: mate.email });
    await removeTeammate(admin, w.brandId, mate.userId);
    const account = async () => (await db().select().from(s.users).where(eq(s.users.id, mate.userId)))[0];
    expect((await account()).deactivatedAt).not.toBeNull();
    expect(await db().select().from(s.reportRecipients).where(eq(s.reportRecipients.brandId, w.brandId))).toEqual([]);
    const r = await inviteUser(admin, { name: 'Mate', email: mate.email, role: 'brand', brand: brand.slug });
    expect(r).toEqual({ name: 'Mate' });
    expect((await account()).deactivatedAt).toBeNull();
    const members = await db().select().from(s.brandMembers).where(eq(s.brandMembers.brandId, w.brandId));
    expect(members.map((m) => m.userId)).toEqual([mate.userId]);
    await expect(inviteUser(admin, { name: 'M', email: mate.email, role: 'brand', brand: brand.slug })).rejects.toThrow(
      /already on this brand/,
    );
    // a creator's email is never turned into a brand account
    const cr = await makeUser('creator');
    await expect(inviteUser(admin, { name: 'C', email: cr.email, role: 'brand', brand: brand.slug })).rejects.toThrow(
      /a creator account/,
    );
  });

  it('won’t approve an applicant whose email could never open the invite', async () => {
    const apply = async (email: string) =>
      (
        await db()
          .insert(s.applications)
          .values({ fullName: 'Pat', email, handle: 'pat' + uid(), platform: 'instagram', placements: ['manychat'] })
          .returning({ id: s.applications.id })
      )[0].id;
    await expect(approveApplication(admin, await apply((await makeUser('brand')).email))).rejects.toThrow(/brand user/);
    const w = await makeWorld();
    const [c] = await db().select().from(s.creators).where(eq(s.creators.id, w.creators[0].id));
    await setCreatorActive(admin, c.id, false);
    await expect(approveApplication(admin, await apply(c.email))).rejects.toThrow(/inactive creator/);
  });

  it('keeps a person’s account and creator record saying the same', async () => {
    const w = await makeWorld();
    const c = w.creators[0];
    const status = async () => (await db().select().from(s.creators).where(eq(s.creators.id, c.id)))[0].status;
    await setCreatorActive(admin, c.id, false);
    await setUserActive(admin, c.userId, true);
    expect(await status()).toBe('active');
    await setUserActive(admin, c.userId, false);
    expect(await status()).toBe('inactive');
  });

  it('shows a brand who did what, without creators’ or AIC’s email addresses', async () => {
    const w = await makeWorld({ enrol: false });
    await inviteCreatorsToCampaign(admin, w.campaignId, [w.creators[0].id], terms(20));
    await answerCampaignInvite(asCreator(w), w.campaignId, 'accept');
    const viewer: Viewer = { ...(await makeUser('brand')), brandIds: [w.brandId] };
    session.viewer = viewer;
    try {
      const events = await listBrandActivity(w.brandId);
      expect(events.length).toBeGreaterThan(1);
      expect(events.map((e) => e.actor.email)).toEqual(events.map(() => null));
      expect(JSON.stringify(events)).not.toMatch(/@test\.example/);
    } finally {
      session.viewer = admin;
    }
  });

  it('never mistakes one brand for another with the same name, or lets a brand have two campaigns called the same', async () => {
    const name = 'Twin ' + uid();
    const a = await makeWorld({ brandName: name });
    expect((await findBrand(name))?.id).toBe(a.brandId);
    const b = await makeWorld({ brandName: name });
    expect(await findBrand(name)).toBeNull();
    expect((await findBrand(b.brandId))?.id).toBe(b.brandId);
    await db().update(s.brands).set({ archivedAt: new Date() }).where(eq(s.brands.id, a.brandId));
    expect((await findBrand(name))?.id).toBe(b.brandId);
    const v = { brand: b.brandId, name: 'Holiday', product: 'B000TEST00', startsOn: '2026-12-01' };
    await createCampaign(admin, v);
    await expect(createCampaign(admin, { ...v, name: ' holiday ' })).rejects.toThrow(/already has a campaign/);
  });

  it('a rate saved from an earlier date takes over from the invite’s, and a future one stays', async () => {
    const w = await makeWorld();
    const c = w.creators[0];
    const rule = (effectiveFrom: string, pct: number, retainerCents = 0) =>
      saveRule(
        admin,
        {
          target: 'creator',
          brandId: w.brandId,
          campaignId: w.campaignId,
          creatorId: c.id,
          manychat: pct * 100,
          linkInBio: pct * 100,
          fbBio: pct * 100,
          growth: pct * 100,
          retainerCents,
          effectiveFrom,
        },
        '2026-12-18',
      );
    const inForce = async (day: string) => {
      const book = await loadRuleBook(db(), { through: '2027-12-31', brandIds: [w.brandId] });
      const q = { creatorId: c.id, brandId: w.brandId, campaignId: w.campaignId };
      return {
        pct: book.ratesFor({ ...q, day }).rates.manychat / 100,
        retainer: book.retainerFor({ ...q, firstDay: day, activeCampaignIds: [w.campaignId] }).cents,
      };
    };
    await rule('2026-12-10', 10); // the invite's
    await rule('2027-03-01', 30); // already agreed for March
    expect(await rule('2026-12-01', 20, 50_000)).toMatchObject({ until: '2027-03-01' });
    expect(await inForce('2026-12-01')).toEqual({ pct: 20, retainer: 50_000 });
    expect(await inForce('2027-01-01')).toEqual({ pct: 20, retainer: 50_000 });
    expect(await inForce('2027-03-01')).toEqual({ pct: 30, retainer: 0 });
  });
});
