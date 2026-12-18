/* AIC Creator Platform: a creator connecting Instagram or Facebook (Creator > Accounts, and onboarding).

   1. startConnect(): the signed-in creator picks a way in. A state is made (state.ts), its cookie set, and the
      browser sent to Instagram's or Facebook's consent page (mock: straight back to our callback).
   2. /api/meta/callback checks the state against the cookie and the session, then completeConnect() exchanges the
      code for a long-lived token, lists the accounts it reaches (Instagram login: that one account; Facebook login:
      each Page and the Instagram account linked to it), seals the tokens and saves the login and its accounts.
      An account already read for another creator isn't taken over. A first sync is queued.
   3. disconnect() stops reading: the tokens are deleted and the accounts stop updating. Past figures stay, as the
      screen promises; Meta's deletion request (deletion.ts) is what removes them.

   Only the creator connects their own accounts: nobody connects for them. Every change is audited in the same
   transaction; no token or code ever reaches a log, an audit row or a URL we build. */
import 'server-only';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { creators, metaLogins, socialAccounts } from '@/db/schema';
import { audit } from '../audit';
import { encryptSecret } from '../crypto';
import { db } from '../db';
import { limit } from '../limits';
import { ActionError, type Viewer } from '../viewer';
import { violatedUnique } from '../amazon/pg';
import { MetaError, REQUIRED, type LoginKind, type MetaClient } from './client';
import { queueSync } from './jobs';
import { callbackUrl, metaClient, waysIn } from './provider';
import { createState, STATE_TTL_SEC, type ReturnTo } from './state';

type Actor = Pick<Viewer, 'userId' | 'role' | 'sessionId' | 'creatorId'>;

export type ConnectStatus =
  | 'connected'
  | 'no-accounts'
  | 'no-instagram'
  | 'account-taken'
  | 'missing-permissions'
  | 'unavailable'
  | 'denied'
  | 'expired'
  | 'failed'
  | 'error';

export const loginContext = (loginId: string) => 'meta-login:' + loginId;
export const pageContext = (accountId: string) => 'meta-page:' + accountId;

export function returnPath(to: ReturnTo | undefined): string {
  return to === 'onboarding' ? '/onboarding/creator' : '/creator/accounts';
}

async function myCreator(v: Actor) {
  if (v.role !== 'creator' || !v.creatorId) throw new ActionError("You don't have access to that.", 'forbidden');
  const [c] = await db()
    .select({
      id: creators.id,
      slug: creators.slug,
      name: creators.name,
      handle: creators.handle,
      status: creators.status,
    })
    .from(creators)
    .where(eq(creators.id, v.creatorId))
    .limit(1);
  if (!c) throw new ActionError("You don't have access to that.", 'forbidden');
  return c;
}

/** Start consent: the consent URL and the state cookie's value (the caller sets the cookie). */
/** Records how a connect attempt ended (every outcome, success or not) in the audit log, so the team can see why
    creators aren't getting connected: Meta's refusals and missing permissions show here, never Meta's own words or
    any token. Never fails the callback: a write that doesn't go through is logged and dropped. */
export async function recordConnectResult(
  v: Actor,
  kind: LoginKind | null,
  status: ConnectStatus,
  ip?: string | null,
  /** Meta's error code on its redirect (letters and underscores only), when it sent one */
  metaError?: string | null,
): Promise<void> {
  try {
    await db().transaction((tx) =>
      audit(
        tx,
        v,
        {
          action: 'meta.connect_result',
          entityType: 'creator',
          entityId: v.creatorId ?? null,
          after: { kind, status, ...(metaError ? { metaError: metaError.replace(/[^a-z_]/gi, '').slice(0, 40) } : {}) },
        },
        ip ?? null,
      ),
    );
  } catch (err) {
    console.warn('[meta] recording a connect result failed: ' + (err instanceof Error ? err.name : 'unknown'));
  }
}

export async function startConnect(
  v: Actor,
  kind: LoginKind,
  returnTo: ReturnTo,
  opts: { client?: MetaClient; ip?: string | null; now?: Date } = {},
): Promise<{ url: string; cookieValue: string; maxAgeSec: number }> {
  const c = await myCreator(v);
  if (!opts.client && !waysIn().includes(kind)) throw new ActionError('That sign in isn’t available yet.', 'conflict');
  await limit('meta-connect:' + v.userId, 10, 10 * 60);
  const client = opts.client ?? metaClient(c);
  if (!client) throw new ActionError('That sign in isn’t available yet.', 'conflict');
  const { state, cookieValue } = await createState({ sessionId: v.sessionId, kind, returnTo, now: opts.now });
  const url = client.authorizeUrl(kind, state, callbackUrl());
  if (!url) throw new ActionError('That sign in isn’t available yet.', 'conflict');
  await db().transaction(async (tx) => {
    await audit(
      tx,
      v,
      { action: 'meta.connect_start', entityType: 'creator', entityId: c.id, after: { kind, returnTo } },
      opts.ip,
    );
  });
  return { url, cookieValue, maxAgeSec: STATE_TTL_SEC };
}

/** an account the login reaches, before it is saved */
interface Found {
  platform: 'instagram' | 'facebook';
  externalId: string;
  name: string;
  followers: number;
  /** Facebook login: the Page token that reads it (the Page itself, or the Page linked to the Instagram account) */
  pageToken: string | null;
}

async function discover(client: MetaClient, kind: LoginKind, token: string): Promise<Found[]> {
  if (kind === 'instagram') {
    const a = await client.instagramSelf(token);
    if (!a.externalId) return [];
    return [
      {
        platform: 'instagram',
        externalId: a.externalId,
        name: '@' + a.username,
        followers: a.followers,
        pageToken: null,
      },
    ];
  }
  const out: Found[] = [];
  for (const p of await client.facebookPages(token)) {
    out.push({
      platform: 'facebook',
      externalId: p.externalId,
      name: p.name,
      followers: p.followers,
      pageToken: p.pageToken,
    });
    if (p.instagram?.externalId) {
      out.push({
        platform: 'instagram',
        externalId: p.instagram.externalId,
        name: '@' + p.instagram.username,
        followers: p.instagram.followers,
        pageToken: p.pageToken,
      });
    }
  }
  return out;
}

/** The callback's work, once the state checked out. */
export async function completeConnect(
  v: Actor,
  kind: LoginKind,
  code: string,
  opts: { client?: MetaClient; ip?: string | null; now?: Date } = {},
): Promise<ConnectStatus> {
  const c = await myCreator(v);
  const client = opts.client ?? metaClient(c);
  if (!client) return 'unavailable';
  const now = opts.now ?? new Date();

  let tokens;
  let found: Found[];
  let name: string;
  try {
    tokens = await client.exchangeCode(kind, code, callbackUrl());
    found = await discover(client, kind, tokens.token);
    name = await client.loginName(kind, tokens.token);
  } catch (err) {
    if (err instanceof MetaError) {
      console.warn(`[meta] ${kind} connect for creator ${c.id} failed: ${err.logLine()}`);
      return 'failed';
    }
    throw err;
  }
  // a login the person unticked the essentials on reads nothing: say so instead of showing "connected"
  if (!REQUIRED[kind].every((p) => tokens.scopes.includes(p))) return 'missing-permissions';

  // an account another creator already has connected stays theirs: a creator can't claim someone else's audience
  const taken = found.length
    ? await db()
        .select({ platform: socialAccounts.platform, externalId: socialAccounts.externalId })
        .from(socialAccounts)
        .innerJoin(metaLogins, eq(metaLogins.id, socialAccounts.loginId))
        .where(
          and(
            ne(socialAccounts.creatorId, c.id),
            eq(socialAccounts.active, true),
            inArray(metaLogins.status, ['connected', 'expired']),
            inArray(
              socialAccounts.externalId,
              found.map((f) => f.externalId),
            ),
          ),
        )
    : [];
  const isTaken = (f: Found) => taken.some((t) => t.platform === f.platform && t.externalId === f.externalId);
  // the same Instagram account can be reached twice (signed in with Instagram, and through the creator's Facebook
  // Page): it's read once, through the login that added it first
  const elsewhere = found.length
    ? await db()
        .select({ platform: socialAccounts.platform, externalId: socialAccounts.externalId, kind: metaLogins.kind })
        .from(socialAccounts)
        .innerJoin(metaLogins, eq(metaLogins.id, socialAccounts.loginId))
        .where(
          and(
            eq(socialAccounts.creatorId, c.id),
            eq(socialAccounts.active, true),
            ne(metaLogins.kind, kind),
            inArray(metaLogins.status, ['connected', 'expired']),
          ),
        )
    : [];
  const isElsewhere = (f: Found) => elsewhere.some((e) => e.platform === f.platform && e.externalId === f.externalId);
  const mine = found.filter((f) => !isTaken(f) && !isElsewhere(f));
  // a login that reaches nothing new is not kept: no token is stored that nothing reads through
  if (!mine.length)
    return found.some(isTaken) ? 'account-taken' : found.some(isElsewhere) ? 'connected' : 'no-accounts';

  try {
    await db().transaction(async (tx) => {
      const [before] = await tx
        .select({ id: metaLogins.id, status: metaLogins.status })
        .from(metaLogins)
        .where(and(eq(metaLogins.creatorId, c.id), eq(metaLogins.kind, kind), eq(metaLogins.metaUserId, tokens.userId)))
        .for('update');
      const id = before?.id ?? crypto.randomUUID();
      const values = {
        name,
        status: 'connected' as const,
        tokenEnc: await encryptSecret(tokens.token, loginContext(id)),
        tokenExpiresAt: tokens.expiresAt,
        scopes: tokens.scopes,
        connectedBy: v.userId,
        expiredAt: null,
        lastError: null,
        updatedAt: now,
      };
      if (before) {
        await tx.update(metaLogins).set(values).where(eq(metaLogins.id, id));
      } else {
        await tx
          .insert(metaLogins)
          .values({ id, creatorId: c.id, kind, metaUserId: tokens.userId, connectedAt: now, ...values });
      }

      // the accounts this login reaches now; any it no longer lists stop updating
      const existing = await tx
        .select({ id: socialAccounts.id, platform: socialAccounts.platform, externalId: socialAccounts.externalId })
        .from(socialAccounts)
        .where(eq(socialAccounts.loginId, id));
      for (const f of mine) {
        const had = existing.find((e) => e.platform === f.platform && e.externalId === f.externalId);
        const accountId = had?.id ?? crypto.randomUUID();
        const row = {
          name: f.name,
          followers: f.followers,
          active: true,
          pageTokenEnc: f.pageToken ? await encryptSecret(f.pageToken, pageContext(accountId)) : null,
          updatedAt: now,
        };
        if (had) await tx.update(socialAccounts).set(row).where(eq(socialAccounts.id, accountId));
        else
          await tx.insert(socialAccounts).values({
            id: accountId,
            loginId: id,
            creatorId: c.id,
            platform: f.platform,
            externalId: f.externalId,
            ...row,
          });
      }
      const gone = existing.filter(
        (e) => !mine.some((f) => f.platform === e.platform && f.externalId === e.externalId),
      );
      if (gone.length) {
        await tx
          .update(socialAccounts)
          .set({ active: false, pageTokenEnc: null, updatedAt: now })
          .where(
            inArray(
              socialAccounts.id,
              gone.map((g) => g.id),
            ),
          );
      }

      await audit(
        tx,
        v,
        {
          action: before ? 'meta.reconnect' : 'meta.connect',
          entityType: 'meta_login',
          entityId: id,
          before: before ? { status: before.status } : null,
          after: {
            kind,
            status: 'connected',
            // counts, not names: the audit trail outlives a Meta deletion request, so it holds nothing read from Meta
            instagram: mine.filter((f) => f.platform === 'instagram').length,
            pages: mine.filter((f) => f.platform === 'facebook').length,
            skipped: found.filter(isTaken).length,
          },
        },
        opts.ip,
      );
      await queueSync(tx, id, 'connect', now);
    });
  } catch (err) {
    // another creator saved the same account between the check above and this write
    if (violatedUnique(err) === 'social_accounts_active_owner_uq') return 'account-taken';
    throw err;
  }
  // Facebook gave only Pages: the creator's Instagram is personal, not linked to a Page, or was left unticked. Say so
  // (the Pages stay connected) unless an Instagram account is already read some other way
  if (kind === 'facebook' && !found.some((f) => f.platform === 'instagram')) {
    const [ig] = await db()
      .select({ id: socialAccounts.id })
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.creatorId, c.id),
          eq(socialAccounts.platform, 'instagram'),
          eq(socialAccounts.active, true),
        ),
      )
      .limit(1);
    if (!ig) return 'no-instagram';
  }
  return 'connected';
}

/** Stop reading through a login: its tokens are deleted and its accounts stop updating. Past figures stay. */
export async function disconnect(v: Actor, loginId: string, opts: { ip?: string | null; now?: Date } = {}) {
  const c = await myCreator(v);
  const now = opts.now ?? new Date();
  await db().transaction(async (tx) => {
    const [l] = await tx
      .select({ id: metaLogins.id, kind: metaLogins.kind, status: metaLogins.status })
      .from(metaLogins)
      .where(and(eq(metaLogins.id, loginId), eq(metaLogins.creatorId, c.id)))
      .for('update');
    if (!l) throw new ActionError('That login isn’t connected any more.', 'not-found');
    await tx
      .update(metaLogins)
      .set({ status: 'revoked', tokenEnc: null, tokenExpiresAt: null, updatedAt: now })
      .where(eq(metaLogins.id, l.id));
    await tx
      .update(socialAccounts)
      .set({ active: false, pageTokenEnc: null, updatedAt: now })
      .where(eq(socialAccounts.loginId, l.id));
    await audit(
      tx,
      v,
      {
        action: 'meta.disconnect',
        entityType: 'meta_login',
        entityId: l.id,
        before: { status: l.status },
        after: { kind: l.kind, status: 'revoked' },
      },
      opts.ip,
    );
  });
}
