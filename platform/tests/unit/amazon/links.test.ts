/* Self-service links (lib/server/amazon/links.ts): one link per placement from the template tag once the brand is
   connected (ManyChat brings the ManyChat growth link), a clear "waiting" answer before, safe to call any number of
   times, inside or outside a transaction. */
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import { AmazonRequestError, type AmazonClient } from '@/lib/server/amazon/client';
import { ensureBrandLinks, ensureLinks } from '@/lib/server/amazon/links';
import { mockAdvertiserId, mockClient } from '@/lib/server/amazon/mock';
import { db as appDb } from '@/lib/server/db';
import { hasDb, testDb, uid } from '../support/db';
import { closeAppDb, connectBrand, enrol, makeBrand, makeCampaign, makeCreator, makeLink } from './fixtures';

describe.skipIf(!hasDb)('ensureLinks', () => {
  const { db, client: pg } = testDb();
  let brandId = '';
  let campaignId = '';
  let aaCampaignId = '';
  const mock = mockClient();

  beforeAll(async () => {
    const b = await makeBrand(db);
    brandId = b.id;
    const c = await makeCampaign(db, brandId);
    campaignId = c.id;
    aaCampaignId = c.aaCampaignId;
  });
  afterAll(async () => {
    await pg.end();
    await closeAppDb();
  });

  const linksFor = (creatorId: string) =>
    db
      .select()
      .from(s.trackingLinks)
      .where(and(eq(s.trackingLinks.campaignId, campaignId), eq(s.trackingLinks.creatorId, creatorId)));

  it('waits for the Amazon connection, and says so', async () => {
    const creator = await makeCreator(db, ['manychat', 'link-in-bio']);
    await enrol(db, campaignId, creator, 'waiting-' + uid());
    const r = await ensureLinks(appDb(), campaignId, creator, { client: mock });
    expect(r.status).toBe('waiting-for-amazon');
    expect(r.message).toMatch(/connects Amazon Ads/);
    expect(r.waiting.sort()).toEqual(['link-in-bio', 'manychat', 'manychat-growth']);
    expect(await linksFor(creator)).toHaveLength(0);
  });

  it('makes one link per placement from the template tag once connected, and only once', async () => {
    await connectBrand(db, brandId);
    const creator = await makeCreator(db, ['manychat', 'link-in-bio', 'facebook-bio-button']);
    const group = 'imani-' + uid();
    await enrol(db, campaignId, creator, group);
    const r = await ensureLinks(appDb(), campaignId, creator, { client: mock });
    expect(r).toMatchObject({ status: 'ready', created: 4, waiting: [] });
    const links = await linksFor(creator);
    // the growth link has its own tag (aa_creativeid mcg) on ManyChat's publisher
    expect(links.map((l) => [l.placement, l.aaCreativeId, l.publisherId]).sort()).toEqual([
      ['facebook-bio-button', 'fb', '9103'],
      ['link-in-bio', 'lib', '9102'],
      ['manychat', 'mc', '9101'],
      ['manychat-growth', 'mcg', '9101'],
    ]);
    for (const l of links) {
      const u = new URL(l.url);
      expect(u.hostname).toBe('www.amazon.com');
      expect(u.searchParams.getAll('tag')).toEqual(['maas']);
      expect(u.searchParams.get('aa_campaignid')).toBe(aaCampaignId);
      expect(u.searchParams.get('aa_adgroupid')).toBe(group);
      expect(u.searchParams.get('aa_creativeid')).toBe(l.aaCreativeId);
      expect(l.url).not.toContain('old-20');
      expect(l.source).toBe('api');
    }
    const audits = await db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.brandId, brandId), eq(s.auditLog.action, 'tracking_link.create')));
    expect(audits.filter((a) => (a.after as { creatorId?: string }).creatorId === creator)).toHaveLength(4);

    const again = await ensureLinks(appDb(), campaignId, creator, { client: mock });
    expect(again).toMatchObject({ status: 'ready', created: 0 });
    expect(again.links).toHaveLength(4);
    expect(await linksFor(creator)).toHaveLength(4);
  });

  it('adds only the missing placement when the creator adds one', async () => {
    const creator = await makeCreator(db, ['manychat']);
    await enrol(db, campaignId, creator, 'grow-' + uid());
    expect((await ensureLinks(appDb(), campaignId, creator, { client: mock })).created).toBe(2);
    await db.insert(s.creatorPlacements).values({ creatorId: creator, placement: 'link-in-bio' });
    const r = await ensureLinks(appDb(), campaignId, creator, { client: mock });
    expect(r.created).toBe(1);
    expect((await linksFor(creator)).map((l) => l.placement).sort()).toEqual([
      'link-in-bio',
      'manychat',
      'manychat-growth',
    ]);
  });

  it('gives a creator who already had ManyChat the growth link on the next pass', async () => {
    const creator = await makeCreator(db, ['link-in-bio']);
    await enrol(db, campaignId, creator, 'later-' + uid());
    expect((await ensureLinks(appDb(), campaignId, creator, { client: mock })).created).toBe(1);
    await db.insert(s.creatorPlacements).values({ creatorId: creator, placement: 'manychat' });
    const r = await ensureLinks(appDb(), campaignId, creator, { client: mock });
    expect(r.created).toBe(2);
    expect((await linksFor(creator)).map((l) => l.placement).sort()).toEqual([
      'link-in-bio',
      'manychat',
      'manychat-growth',
    ]);
  });

  it('works inside the caller’s transaction (and rolls back with it)', async () => {
    const creator = await makeCreator(db, ['manychat']);
    await enrol(db, campaignId, creator, 'tx-' + uid());
    await appDb()
      .transaction(async (tx) => {
        const r = await ensureLinks(tx, campaignId, creator, { client: mock });
        expect(r.created).toBe(2);
        tx.rollback();
      })
      .catch(() => {});
    expect(await linksFor(creator)).toHaveLength(0);
    await appDb().transaction(async (tx) => {
      expect((await ensureLinks(tx, campaignId, creator, { client: mock })).created).toBe(2);
    });
    expect(await linksFor(creator)).toHaveLength(2);
  });

  it('live, inside a transaction: queues the Amazon call for after the commit, once', async () => {
    const live: AmazonClient = { ...mock, mode: 'live' };
    const creator = await makeCreator(db, ['manychat']);
    await enrol(db, campaignId, creator, 'live-' + uid());
    for (let i = 0; i < 2; i++) {
      await appDb().transaction(async (tx) => {
        const r = await ensureLinks(tx, campaignId, creator, { client: live });
        expect(r.status).toBe('queued');
      });
    }
    const jobs = await db.execute(
      sql`select id from jobs where kind = 'amazon.links' and status = 'queued' and payload->>'creatorId' = ${creator}`,
    );
    expect(jobs).toHaveLength(1);
    expect(await linksFor(creator)).toHaveLength(0);
    // the job (outside any transaction) then makes them
    const r = await ensureLinks(appDb(), campaignId, creator, { client: live });
    expect(r.created).toBe(2);
  });

  it('answers clearly when there is nothing to make yet', async () => {
    const invited = await makeCreator(db, ['manychat']);
    await enrol(db, campaignId, invited, 'inv-' + uid(), 'invited');
    expect((await ensureLinks(appDb(), campaignId, invited, { client: mock })).status).toBe('not-active');

    const noPlacements = await makeCreator(db, []);
    await enrol(db, campaignId, noPlacements, 'none-' + uid());
    expect((await ensureLinks(appDb(), campaignId, noPlacements, { client: mock })).status).toBe('no-placements');

    const stranger = await makeCreator(db, ['manychat']);
    expect((await ensureLinks(appDb(), campaignId, stranger, { client: mock })).status).toBe('not-found');

    const noProduct = await makeCampaign(db, brandId, { productUrl: null });
    const c = await makeCreator(db, ['manychat']);
    await enrol(db, noProduct.id, c, 'np-' + uid());
    expect((await ensureLinks(appDb(), noProduct.id, c, { client: mock })).status).toBe('no-product-url');
  });

  it('refuses an aa_adgroupid Amazon would reject', async () => {
    const creator = await makeCreator(db, ['manychat']);
    await enrol(db, campaignId, creator, 'bad&group-' + uid());
    const r = await ensureLinks(appDb(), campaignId, creator, { client: mock });
    expect(r.status).toBe('invalid');
    expect(r.message).toMatch(/can't contain &/);
    expect(await linksFor(creator)).toHaveLength(0);
  });

  it('uses the publisher an admin chose for the placement', async () => {
    const value = { publishers: { manychat: '9104', 'link-in-bio': '', 'facebook-bio-button': '' } };
    await db
      .insert(s.platformSettings)
      .values({ key: 'amazon', value })
      .onConflictDoUpdate({ target: s.platformSettings.key, set: { value } });
    try {
      const creator = await makeCreator(db, ['manychat']);
      await enrol(db, campaignId, creator, 'pub-' + uid());
      await ensureLinks(appDb(), campaignId, creator, { client: mock });
      const links = await linksFor(creator);
      // the growth link, with no publisher of its own, uses ManyChat's
      expect(links.map((l) => [l.placement, l.publisherId]).sort()).toEqual([
        ['manychat', '9104'],
        ['manychat-growth', '9104'],
      ]);
      for (const l of links) expect(l.url).toContain('_static_9_9104');
    } finally {
      await db.delete(s.platformSettings).where(eq(s.platformSettings.key, 'amazon'));
    }
  });

  it('live, with no publisher chosen: waits for the admin', async () => {
    const live: AmazonClient = { ...mock, mode: 'live', defaultPublisherId: () => null };
    const creator = await makeCreator(db, ['manychat']);
    await enrol(db, campaignId, creator, 'nopub-' + uid());
    const r = await ensureLinks(appDb(), campaignId, creator, { client: live });
    expect(r.status).toBe('waiting-for-publisher');
  });

  it('fills in the advertiser of a single-advertiser profile, and asks for it on the template tag', async () => {
    const b = await makeBrand(db);
    await connectBrand(db, b.id, { profileId: '3000000077' });
    const c = await makeCampaign(db, b.id);
    const creator = await makeCreator(db, ['manychat']);
    await enrol(db, c.id, creator, 'adv-' + uid());
    const asked: (string[] | undefined)[] = [];
    const spy: AmazonClient = {
      ...mock,
      getTemplateTags: async (call, pubs, advertisers) => {
        asked.push(advertisers);
        return mock.getTemplateTags(call, pubs, advertisers);
      },
    };
    expect((await ensureLinks(appDb(), c.id, creator, { client: spy })).created).toBe(2);
    const advertiser = mockAdvertiserId('3000000077', 0);
    const [conn] = await db.select().from(s.amazonConnections).where(eq(s.amazonConnections.brandId, b.id));
    expect(conn.advertiserId).toBe(advertiser);
    // the first call lists the profile's advertisers; the link's call names the brand's
    expect(asked).toEqual([undefined, [advertiser]]);
    const audits = await db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.brandId, b.id), eq(s.auditLog.action, 'amazon.advertiser')));
    expect(audits).toHaveLength(1);
  });

  it('a vendor profile with several advertisers waits until one is chosen, then uses it', async () => {
    const b = await makeBrand(db, { accountType: 'vendor' });
    await connectBrand(db, b.id, { profileId: '3000000088' });
    const c = await makeCampaign(db, b.id);
    const creator = await makeCreator(db, ['manychat']);
    await enrol(db, c.id, creator, 'vendor-' + uid());
    const r = await ensureLinks(appDb(), c.id, creator, { client: mock });
    expect(r.status).toBe('waiting-for-amazon');
    expect(r.message).toMatch(/chooses which advertiser/);

    const chosen = mockAdvertiserId('3000000088', 1);
    await db.update(s.amazonConnections).set({ advertiserId: chosen }).where(eq(s.amazonConnections.brandId, b.id));
    const done = await ensureLinks(appDb(), c.id, creator, { client: mock });
    expect(done).toMatchObject({ status: 'ready', created: 2 });
    // the maas value carries the chosen advertiser (the mock builds it from the advertiser id)
    const other = await mock.getTemplateTags(
      { region: 'na', accessToken: 'mock-at-x', brandId: b.id, profileId: '3000000088' },
      ['9101'],
      [mockAdvertiserId('3000000088', 0)],
    );
    expect(done.links[0].url).not.toContain(new URLSearchParams(other[0].tag.slice(1)).get('maas')!);
  });

  it('answers one fixed sentence when Amazon fails, keeping Amazon’s words for the log', async () => {
    const failing: AmazonClient = {
      ...mock,
      getTemplateTags: async () => {
        throw new AmazonRequestError('the template tag', 400, 'publisher 9101 is not supported for ENTITY1');
      },
    };
    const creator = await makeCreator(db, ['manychat']);
    await enrol(db, campaignId, creator, 'fail-' + uid());
    const r = await ensureLinks(appDb(), campaignId, creator, { client: failing });
    expect(r).toMatchObject({
      status: 'amazon-error',
      message: "Amazon couldn't make the link right now.",
      created: 0,
    });
  });

  it('counts a live imported link as the placement’s link until it ends', async () => {
    const creator = await makeCreator(db, ['manychat']);
    await enrol(db, campaignId, creator, 'console-' + uid());
    const imported = await makeLink(db, {
      brandId,
      campaignId,
      creatorId: creator,
      placement: 'manychat',
      aaCampaignId: 'Console campaign',
      aaAdgroupId: 'Console group ' + uid(),
      aaCreativeId: 'console',
      source: 'imported',
    });
    // the imported link covers ManyChat; only the growth link is made
    expect(await ensureLinks(appDb(), campaignId, creator, { client: mock })).toMatchObject({
      status: 'ready',
      created: 1,
    });
    await db.update(s.trackingLinks).set({ endedAt: new Date() }).where(eq(s.trackingLinks.id, imported));
    const r = await ensureLinks(appDb(), campaignId, creator, { client: mock });
    expect(r).toMatchObject({ status: 'ready', created: 1 });
    expect(r.links.map((l) => [l.placement, !!l.endedAt]).sort()).toEqual([
      ['manychat', false],
      ['manychat', true],
      ['manychat-growth', false],
    ]);
  });

  it('ensureBrandLinks makes every waiting link once the brand connects', async () => {
    const b = await makeBrand(db);
    const c = await makeCampaign(db, b.id);
    const one = await makeCreator(db, ['manychat', 'link-in-bio']);
    const two = await makeCreator(db, ['facebook-bio-button']);
    await enrol(db, c.id, one, 'one-' + uid());
    await enrol(db, c.id, two, 'two-' + uid());
    expect((await ensureLinks(appDb(), c.id, one, { client: mock })).status).toBe('waiting-for-amazon');
    await connectBrand(db, b.id);
    const r = await ensureBrandLinks(b.id, { client: mock });
    expect(r).toMatchObject({ checked: 2, created: 4, problems: 0 });
    expect((await ensureBrandLinks(b.id, { client: mock })).created).toBe(0);
  });
});
