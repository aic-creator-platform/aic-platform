/* Instagram and Facebook through Meta (lib/server/meta) against the mock Meta: campaign matching, Meta's signed
   requests, connecting (state, sealed tokens, accounts, the first sync queued), the sync's posts and daily totals,
   an account another creator holds, disconnecting, and Meta's deletion and deauthorize requests. */
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import { decryptSecret } from '@/lib/server/crypto';
import {
  completeConnect,
  disconnect,
  loginContext,
  recordConnectResult,
  startConnect,
} from '@/lib/server/meta/connect';
import { handleMetaRequest, parseSignedRequest } from '@/lib/server/meta/deletion';
import { liveClient } from '@/lib/server/meta/client';
import { mockClient } from '@/lib/server/meta/mock';
import { verifyState } from '@/lib/server/meta/state';
import { matchCampaign, syncLogin } from '@/lib/server/meta/sync';
import { ActionError } from '@/lib/server/viewer';
import { hasDb, testDb, uid } from '../support/db';
import { closeAppDb, enrol, makeBrand, makeCampaign, makeUser } from '../amazon/fixtures';

const b64url = (b: Buffer | string) =>
  Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function signed(payload: object, secret: string): Promise<string> {
  const body = b64url(JSON.stringify(payload));
  const k = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = Buffer.from(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(body)));
  return b64url(sig) + '.' + body;
}

describe('matching a post to a campaign', () => {
  const e = (id: string, campaign: string, brand: string, startsOn: string, endsOn: string | null = null) => ({
    campaignId: id,
    campaign,
    brand,
    startsOn,
    endsOn,
  });
  it('takes the one campaign live on the posting day', () => {
    const list = [
      e('a', 'Winter Glow', 'Haverly Skin', '2026-11-01', '2026-11-30'),
      e('b', 'Spring', 'Jupi', '2026-12-01'),
    ];
    expect(matchCampaign('2026-11-15T10:00:00Z', 'new serum', list)).toBe('a');
    expect(matchCampaign('2026-12-03T10:00:00Z', 'new serum', list)).toBe('b');
    expect(matchCampaign('2026-10-03T10:00:00Z', 'new serum', list)).toBeNull();
  });
  it('lets the caption decide between two live campaigns, and leaves a tie unmatched', () => {
    const list = [e('a', 'Winter Glow', 'Haverly Skin', '2026-11-01'), e('b', 'Daily SPF', 'Jupi', '2026-11-01')];
    expect(matchCampaign('2026-11-15T10:00:00Z', 'my #haverlyskin routine', list)).toBe('a');
    expect(matchCampaign('2026-11-15T10:00:00Z', 'Daily SPF from @jupi', list)).toBe('b');
    expect(matchCampaign('2026-11-15T10:00:00Z', 'morning routine', list)).toBeNull();
  });
});

describe("Meta's signed requests", () => {
  const fb = { secret: 'test-app-secret', kind: 'facebook' as const };
  const ig = { secret: 'test-instagram-secret', kind: 'instagram' as const };
  const now = () => Math.floor(Date.now() / 1000);
  it('accepts one signed with an app secret, and says whose logins it may touch', async () => {
    const raw = await signed({ algorithm: 'HMAC-SHA256', user_id: '1789', issued_at: now() }, ig.secret);
    expect(await parseSignedRequest(raw, [fb, ig])).toMatchObject({ user_id: '1789', kind: 'instagram' });
  });
  it('refuses a wrong signature, another algorithm, an undated or old request, and junk', async () => {
    const t = now();
    const bad = async (payload: object, secret: string) => parseSignedRequest(await signed(payload, secret), [fb]);
    expect(await bad({ algorithm: 'HMAC-SHA256', user_id: '1', issued_at: t }, 'nope')).toBeNull();
    expect(await bad({ algorithm: 'MD5', user_id: '1', issued_at: t }, fb.secret)).toBeNull();
    expect(await bad({ algorithm: 'HMAC-SHA256', user_id: '1' }, fb.secret)).toBeNull();
    expect(await bad({ algorithm: 'HMAC-SHA256', user_id: '1', issued_at: t - 3 * 86400 }, fb.secret)).toBeNull();
    expect(await parseSignedRequest('not.a.request', [fb])).toBeNull();
    expect(await parseSignedRequest('', [fb])).toBeNull();
    expect(
      await parseSignedRequest(await signed({ algorithm: 'HMAC-SHA256', user_id: '1', issued_at: t }, fb.secret), []),
    ).toBeNull();
  });
});

describe('reading Meta’s answers', () => {
  const answer = (status: number, body: string) => async () => new Response(body, { status });
  const client = (f: () => Promise<Response>) =>
    liveClient({ appId: '1', appSecret: 's', instagramAppId: '2', instagramAppSecret: 't', fetch: f as typeof fetch });
  it('only a refused token expires a login: an ordinary OAuthException (#100) does not', async () => {
    const ordinary = client(answer(400, '{"error":{"type":"OAuthException","code":100,"message":"x"}}'));
    await expect(ordinary.instagramSelf('t')).rejects.toMatchObject({ kind: 'other', code: 100 });
    const refused = client(answer(400, '{"error":{"type":"OAuthException","code":190,"message":"x"}}'));
    await expect(refused.instagramSelf('t')).rejects.toMatchObject({ kind: 'auth' });
    const throttled = client(answer(400, '{"error":{"type":"OAuthException","code":4,"message":"x"}}'));
    await expect(throttled.instagramSelf('t')).rejects.toMatchObject({ kind: 'rate' });
  });
  it('keeps 17-digit ids exact', async () => {
    const c = client(answer(200, '{"user_id":17841400000000123,"username":"a","followers_count":5}'));
    expect((await c.instagramSelf('t')).externalId).toBe('17841400000000123');
  });
});

describe.skipIf(!hasDb)('connecting Instagram and Facebook', () => {
  const { db, client: pg } = testDb();
  afterAll(async () => {
    await pg.end();
    await closeAppDb();
  });

  async function creator() {
    const id = uid();
    const userId = await makeUser(db, 'creator');
    const [c] = await db
      .insert(s.creators)
      .values({
        userId,
        slug: 'meta-' + id,
        name: 'Meta ' + id,
        email: `meta-${id}@test.example`,
        handle: 'meta' + id,
        status: 'active',
      })
      .returning({ id: s.creators.id, slug: s.creators.slug, name: s.creators.name, handle: s.creators.handle });
    const actor = { userId, role: 'creator' as const, sessionId: crypto.randomUUID(), creatorId: c.id };
    return { c, actor, client: mockClient(c, { appUrl: 'http://127.0.0.1:3999' }) };
  }

  it('starts consent with a state bound to the session; the mock comes back to our callback', async () => {
    const { actor, client } = await creator();
    const started = await startConnect(actor, 'instagram', 'onboarding', { client });
    const u = new URL(started.url);
    expect(u.pathname).toBe('/api/meta/callback');
    const check = await verifyState({
      cookieValue: started.cookieValue,
      state: u.searchParams.get('state'),
      sessionId: actor.sessionId,
    });
    expect(check).toEqual({ ok: true, kind: 'instagram', returnTo: 'onboarding' });
    const other = await verifyState({
      cookieValue: started.cookieValue,
      state: u.searchParams.get('state'),
      sessionId: crypto.randomUUID(),
    });
    expect(other.ok).toBe(false);
  });

  it('only a creator connects, for themselves', async () => {
    const { client } = await creator();
    const admin = { userId: await makeUser(db, 'admin'), role: 'admin' as const, sessionId: 'x', creatorId: null };
    await expect(startConnect(admin, 'instagram', 'accounts', { client })).rejects.toBeInstanceOf(ActionError);
  });

  it('saves the login sealed, its accounts, and queues a first sync; the sync reads posts and today’s totals', async () => {
    const { c, actor, client } = await creator();
    const brand = await makeBrand(db);
    const camp = await makeCampaign(db, brand.id);
    await enrol(db, camp.id, c.id, 'ag' + uid());

    expect(await completeConnect(actor, 'facebook', 'mockfacebookcode', { client })).toBe('connected');
    const [login] = await db.select().from(s.metaLogins).where(eq(s.metaLogins.creatorId, c.id));
    expect(login.status).toBe('connected');
    expect(login.tokenEnc).not.toContain('mock-');
    expect(await decryptSecret(login.tokenEnc!, loginContext(login.id))).toBe('mock-facebook-' + c.slug);
    const accounts = await db.select().from(s.socialAccounts).where(eq(s.socialAccounts.loginId, login.id));
    expect(accounts.map((a) => a.platform).sort()).toEqual(['facebook', 'instagram']);
    expect(accounts.every((a) => a.pageTokenEnc)).toBe(true);
    const queued = await db
      .select()
      .from(s.jobs)
      .where(and(eq(s.jobs.kind, 'meta.sync'), eq(s.jobs.status, 'queued')));
    expect(queued.some((j) => (j.payload as { loginId?: string }).loginId === login.id)).toBe(true);
    const audits = await db.select().from(s.auditLog).where(eq(s.auditLog.entityId, login.id));
    expect(audits.map((a) => a.action)).toContain('meta.connect');
    expect(JSON.stringify(audits)).not.toContain('mock-facebook');

    const r = await syncLogin(login.id, { client });
    expect(r.ok).toBe(true);
    const posts = await db.select().from(s.socialPosts).where(eq(s.socialPosts.creatorId, c.id));
    expect(posts.length).toBe(r.posts);
    expect(posts.length).toBeGreaterThan(0);
    expect(posts.every((p) => p.campaignId === camp.id)).toBe(true);
    const days = await db.select().from(s.socialPostDays).where(eq(s.socialPostDays.postId, posts[0].id));
    expect(days).toHaveLength(1);
    expect(days[0].day).toBe(new Date().toISOString().slice(0, 10));
    // a second read the same day updates the day, it doesn't add one
    await syncLogin(login.id, { client });
    expect(await db.select().from(s.socialPostDays).where(eq(s.socialPostDays.postId, posts[0].id))).toHaveLength(1);
  });

  it('won’t hand one creator’s account to another', async () => {
    const a = await creator();
    const b = await creator();
    expect(await completeConnect(a.actor, 'instagram', 'mockinstagramcode', { client: a.client })).toBe('connected');
    expect(await completeConnect(b.actor, 'instagram', 'mockinstagramcode', { client: a.client })).toBe(
      'account-taken',
    );
    expect(await db.select().from(s.socialAccounts).where(eq(s.socialAccounts.creatorId, b.c.id))).toHaveLength(0);
  });

  it('disconnecting stops reading and deletes the token; posts stay', async () => {
    const { c, actor, client } = await creator();
    await completeConnect(actor, 'instagram', 'mockinstagramcode', { client });
    const [login] = await db.select().from(s.metaLogins).where(eq(s.metaLogins.creatorId, c.id));
    await syncLogin(login.id, { client });
    await disconnect(actor, login.id);
    const [after] = await db.select().from(s.metaLogins).where(eq(s.metaLogins.id, login.id));
    expect(after.status).toBe('revoked');
    expect(after.tokenEnc).toBeNull();
    expect((await db.select().from(s.socialAccounts).where(eq(s.socialAccounts.loginId, login.id)))[0].active).toBe(
      false,
    );
    expect((await db.select().from(s.socialPosts).where(eq(s.socialPosts.creatorId, c.id))).length).toBeGreaterThan(0);
    expect((await syncLogin(login.id, { client })).posts).toBe(0);
    // someone else's login can't be disconnected
    const other = await creator();
    await expect(disconnect(other.actor, login.id)).rejects.toBeInstanceOf(ActionError);
  });

  it('Meta’s deletion request deletes the login and everything read through it; deauthorize only stops it', async () => {
    const one = await creator();
    await completeConnect(one.actor, 'instagram', 'mockinstagramcode', { client: one.client });
    const [l1] = await db.select().from(s.metaLogins).where(eq(s.metaLogins.creatorId, one.c.id));
    await syncLogin(l1.id, { client: one.client });
    // a request signed with Facebook's secret doesn't touch an Instagram login
    await handleMetaRequest(l1.metaUserId, 'facebook', 'data-deletion');
    expect(await db.select().from(s.metaLogins).where(eq(s.metaLogins.id, l1.id))).toHaveLength(1);
    const code = await handleMetaRequest(l1.metaUserId, 'instagram', 'data-deletion');
    expect(code).toMatch(/^[A-Z0-9]{6,32}$/);
    expect(await db.select().from(s.metaLogins).where(eq(s.metaLogins.id, l1.id))).toHaveLength(0);
    expect(await db.select().from(s.socialPosts).where(eq(s.socialPosts.creatorId, one.c.id))).toHaveLength(0);
    const [rec] = await db.select().from(s.metaDeletions).where(eq(s.metaDeletions.confirmationCode, code));
    expect(rec.logins).toBe(1);
    expect(rec.metaUserId).not.toContain(l1.metaUserId);

    const two = await creator();
    await completeConnect(two.actor, 'instagram', 'mockinstagramcode', { client: two.client });
    const [l2] = await db.select().from(s.metaLogins).where(eq(s.metaLogins.creatorId, two.c.id));
    await handleMetaRequest(l2.metaUserId, 'instagram', 'deauthorize');
    const [after] = await db.select().from(s.metaLogins).where(eq(s.metaLogins.id, l2.id));
    expect(after.status).toBe('revoked');
    expect(after.tokenEnc).toBeNull();
  });
  it('keeps no names read from Meta in the audit trail', async () => {
    const { c, actor, client } = await creator();
    await completeConnect(actor, 'facebook', 'mockfacebookcode', { client });
    const [login] = await db.select().from(s.metaLogins).where(eq(s.metaLogins.creatorId, c.id));
    const accounts = await db.select().from(s.socialAccounts).where(eq(s.socialAccounts.loginId, login.id));
    const audits = JSON.stringify(await db.select().from(s.auditLog).where(eq(s.auditLog.entityId, login.id)));
    for (const a of accounts) expect(audits).not.toContain(a.name.replace(/^@/, ''));
  });

  it('says so when the essential permissions were unticked, and keeps nothing', async () => {
    const { c, actor, client } = await creator();
    const stingy = {
      ...client,
      exchangeCode: async (...a: Parameters<typeof client.exchangeCode>) => ({
        ...(await client.exchangeCode(...a)),
        scopes: ['instagram_basic'],
      }),
    };
    expect(await completeConnect(actor, 'facebook', 'mockfacebookcode', { client: stingy })).toBe(
      'missing-permissions',
    );
    expect(await db.select().from(s.metaLogins).where(eq(s.metaLogins.creatorId, c.id))).toHaveLength(0);
  });

  it('records how each connect ended, with Meta’s error code and nothing else from Meta', async () => {
    const { c, actor } = await creator();
    await recordConnectResult(actor, 'facebook', 'missing-permissions', '198.51.100.7');
    await recordConnectResult(actor, 'facebook', 'failed', null, 'app_not_setup: <script>');
    const rows = await db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.entityId, c.id), eq(s.auditLog.action, 'meta.connect_result')))
      .orderBy(s.auditLog.at);
    expect(rows.map((r) => r.after)).toEqual([
      { kind: 'facebook', status: 'missing-permissions' },
      { kind: 'facebook', status: 'failed', metaError: 'app_not_setupscript' },
    ]);
    expect(rows[0]).toMatchObject({ actorUserId: actor.userId, actorRole: 'creator', entityType: 'creator' });
  });

  it('a Facebook login outlives its 60-day user token (its Pages’ tokens still read); an Instagram one doesn’t', async () => {
    const { c, actor, client } = await creator();
    await completeConnect(actor, 'instagram', 'mockinstagramcode', { client });
    await completeConnect(actor, 'facebook', 'mockfacebookcode', { client });
    const past = new Date(Date.now() - 86_400_000);
    await db.update(s.metaLogins).set({ tokenExpiresAt: past }).where(eq(s.metaLogins.creatorId, c.id));
    const logins = await db.select().from(s.metaLogins).where(eq(s.metaLogins.creatorId, c.id));
    for (const l of logins) await syncLogin(l.id, { client });
    const after = await db.select().from(s.metaLogins).where(eq(s.metaLogins.creatorId, c.id));
    expect(after.find((l) => l.kind === 'facebook')!.status).toBe('connected');
    expect(after.find((l) => l.kind === 'instagram')!.status).toBe('expired');
  });

  it('an account whose owner’s login expired still isn’t anyone else’s', async () => {
    const a = await creator();
    const b = await creator();
    await completeConnect(a.actor, 'instagram', 'mockinstagramcode', { client: a.client });
    await db.update(s.metaLogins).set({ status: 'expired' }).where(eq(s.metaLogins.creatorId, a.c.id));
    expect(await completeConnect(b.actor, 'instagram', 'mockinstagramcode', { client: a.client })).toBe(
      'account-taken',
    );
  });
});
