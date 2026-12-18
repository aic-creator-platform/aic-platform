/* The Amazon server actions (lib/actions/amazon.ts): fields checked, roles and brands enforced, the state cookie
   set on the connect answer, and CSV problems shown by line. The signed-in person and the cookie jar are stood in
   for (Next's request context doesn't exist in a unit test); everything else is real. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';
import { hasDb, testDb } from '../support/db';
import { closeAppDb, connectBrand, makeBrand, makeUser } from './fixtures';

type Who = { userId: string; role: 'admin' | 'brand' | 'creator'; sessionId: string; brandIds: string[] } | null;
const ctx = vi.hoisted(() => ({
  who: null as Who,
  active: null as string | null,
  jar: new Map<string, { value: string; options: Record<string, unknown> }>(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (ctx.jar.has(name) ? { name, value: ctx.jar.get(name)!.value } : undefined),
    set: (name: string, value: string, options: Record<string, unknown>) => ctx.jar.set(name, { value, options }),
  }),
  headers: async () => new Headers(),
}));
vi.mock('@/lib/server/viewer', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/server/viewer')>();
  const viewer = () =>
    ctx.who ? { ...ctx.who, name: 'Test', email: 'test@test.example', image: null, creatorId: null } : null;
  return {
    ...real,
    getViewer: async () => viewer(),
    requireActor: async (...roles: string[]) => {
      const v = viewer();
      if (!v) throw new real.ActionError('Your session has ended. Sign in again.', 'unauthenticated');
      if (roles.length && !roles.includes(v.role))
        throw new real.ActionError("You don't have access to that.", 'forbidden');
      return v;
    },
    activeBrandId: async () => ctx.active,
    clientIp: async () => null,
  };
});

const actions = await import('@/lib/actions/amazon');

describe.skipIf(!hasDb)('amazon actions', () => {
  const { db, client: pg } = testDb();
  let brandId = '';
  let brandUser: NonNullable<Who>;
  let admin: NonNullable<Who>;

  beforeAll(async () => {
    brandId = (await makeBrand(db)).id;
    brandUser = {
      userId: await makeUser(db, 'brand', brandId),
      role: 'brand',
      sessionId: crypto.randomUUID(),
      brandIds: [brandId],
    };
    admin = { userId: await makeUser(db, 'admin'), role: 'admin', sessionId: crypto.randomUUID(), brandIds: [] };
  });
  beforeEach(() => {
    ctx.jar.clear();
    ctx.active = null;
    ctx.who = null;
  });
  afterAll(async () => {
    await pg.end();
    await closeAppDb();
  });

  it('connectAmazonAds answers the consent URL and sets the state cookie for the brand being viewed', async () => {
    ctx.who = brandUser;
    ctx.active = brandId;
    const a = await actions.connectAmazonAds({ return_to: 'onboarding' });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(a.url).toMatch(/^http:\/\/127\.0\.0\.1:3999\/api\/amazon\/callback\?code=mock-/);
    const cookie = ctx.jar.get('aic-amazon-state')!;
    expect(cookie.value).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(cookie.options).toMatchObject({ httpOnly: true, sameSite: 'lax', maxAge: 600, path: '/' });
  });

  it('refuses the signed-out, creators, another brand, and admins who name no brand', async () => {
    expect(await actions.connectAmazonAds({})).toEqual({ ok: false, error: 'Your session has ended. Sign in again.' });
    ctx.who = { ...brandUser, role: 'creator', brandIds: [] };
    expect(await actions.connectAmazonAds({ brand_id: brandId })).toEqual({
      ok: false,
      error: "You don't have access to that.",
    });
    ctx.who = brandUser;
    const other = (await makeBrand(db)).id;
    expect(await actions.connectAmazonAds({ brand_id: other })).toEqual({
      ok: false,
      error: "You don't have access to that brand.",
    });
    ctx.who = admin;
    expect(await actions.connectAmazonAds({})).toEqual({ ok: false, error: 'Choose a brand first.' });
    expect(await actions.connectAmazonAds({ brand_id: 'nope' })).toEqual({
      ok: false,
      error: 'That record no longer exists.',
    });
    expect(ctx.jar.size).toBe(0);
  });

  it('saveAdvertiserProfile checks the field, and disconnect and retry work for the brand', async () => {
    ctx.who = brandUser;
    ctx.active = brandId;
    expect(await actions.saveAdvertiserProfile({ advertiser_profile: 'Haverly Skin (US)' })).toEqual({
      ok: false,
      error: 'Choose an advertiser profile.',
    });
    await connectBrand(db, brandId);
    expect(await actions.retrySync({})).toEqual({ ok: true, queued: true });
    expect(await actions.disconnectAmazonAds({ brand_id: brandId })).toEqual({ ok: true });
    const [c] = await db.select().from(s.amazonConnections).where(eq(s.amazonConnections.brandId, brandId));
    expect(c.status).toBe('disconnected');
    expect(await actions.retrySync({})).toEqual({ ok: false, error: 'Connect Amazon Ads again before syncing.' });
  });

  it('importAmazonCsv is for admins, and shows the file’s problems by line', async () => {
    ctx.who = brandUser;
    const fields = {
      brand_id: brandId,
      kind: 'tags',
      step: 'preview',
      csv: 'Campaign,Ad group,Tag\nA,B,https://evil.example/x?maas=1',
    };
    expect(await actions.importAmazonCsv(fields)).toEqual({ ok: false, error: "You don't have access to that." });
    ctx.who = admin;
    expect(await actions.importAmazonCsv(fields)).toEqual({
      ok: false,
      error: 'Line 2: The tag URL must land on an Amazon page.',
    });
    const good = await actions.importAmazonCsv({
      ...fields,
      csv: 'Campaign,Ad group,Tag\nA,B,https://www.amazon.com/dp/B01?maas=maas_adg_1_afap_abs&ref_=aa_maas&tag=maas',
    });
    expect(good.ok && good.tags?.length).toBe(1);
    expect(await actions.importAmazonCsv({ ...fields, step: 'commit', assign: ['2|x|y|manychat'] })).toEqual({
      ok: false,
      error: 'Assign each tag to a campaign, a creator and a placement.',
    });
  });

  it('saveAmazonPublishers is for admins, accepts only known publishers, and is audited', async () => {
    ctx.who = brandUser;
    expect((await actions.saveAmazonPublishers({ publisher_manychat: '9101' })).ok).toBe(false);
    ctx.who = admin;
    expect(await actions.saveAmazonPublishers({ publisher_manychat: '424242' })).toEqual({
      ok: false,
      error: 'Choose a publisher from the list.',
    });
    expect(await actions.saveAmazonPublishers({ publisher_manychat: '9101', publisher_link_in_bio: '9102' })).toEqual({
      ok: true,
    });
    const [row] = await db.select().from(s.platformSettings).where(eq(s.platformSettings.key, 'amazon'));
    // the growth link left empty: it uses ManyChat's publisher
    expect(row.value).toEqual({
      publishers: { manychat: '9101', 'link-in-bio': '9102', 'facebook-bio-button': '', 'manychat-growth': '' },
    });
    const audits = await db.select().from(s.auditLog).where(eq(s.auditLog.entityId, 'amazon'));
    expect(audits.at(-1)?.after).toEqual({ publishers: (row.value as { publishers: unknown }).publishers });
    await db.delete(s.platformSettings).where(eq(s.platformSettings.key, 'amazon'));
  });
});
