/* AIC Creator Platform: connecting a brand's Amazon Ads account.

   1. startConnect(): a brand user (for their own brand) or an admin (for the brand they chose) starts consent. A
      state is made (state.ts), its cookie set, and the person sent to Amazon's consent page for the brand's region
      (in mock mode, straight to our callback with a mock code). Scope: advertising::campaign_management.
   2. /api/amazon/callback: the state is checked against the cookie and the session, then completeConnect()
      exchanges the code, stores the refresh and access tokens encrypted, and lists the advertiser profiles. Exactly
      one eligible profile holding exactly one advertiser is saved at once (profile and advertiser together);
      otherwise the person chooses both (listProfilesFor, saveProfile).
   3. With a profile and advertiser saved, the brand's waiting links are made and a first sync is queued.

   disconnect() forgets the tokens. Login with Amazon has no endpoint to revoke an Ads API refresh token, so the
   brand removes AIC's access on Amazon's side themselves (Amazon account, Login with Amazon apps) if they want to;
   from our side the token is deleted and never used again.

   Every change is audited in the same transaction; no token or code ever reaches a log, an audit row or a URL we
   build. */
import 'server-only';
import { eq } from 'drizzle-orm';
import { amazonConnections, brands } from '@/db/schema';
import { audit } from '../audit';
import { db } from '../db';
import { limit } from '../limits';
import { ActionError, assertBrand, type Viewer } from '../viewer';
import { ADVERTISER_TAKEN, advertiserTaken, discoverAdvertisers, type AdvertiserChoice } from './advertisers';
import { AmazonError, type AmazonClient, type AmazonProfile } from './client';
import { queueBrandLinks, queueManualSync } from './jobs';
import { violatedUnique } from './pg';
import { amazonClient, callbackUrl } from './provider';
import { createState, STATE_TTL_SEC, type ReturnTo } from './state';
import { sealTokens, withSession } from './tokens';

type Actor = Pick<Viewer, 'userId' | 'role' | 'sessionId' | 'brandIds'>;

export type ConnectStatus =
  'connected' | 'choose-profile' | 'no-profile' | 'advertiser-taken' | 'failed' | 'denied' | 'expired' | 'error';

/** where the callback sends the person back to, with ?amazon=<status> */
export async function returnPath(
  v: Pick<Viewer, 'role'>,
  brandId: string | null,
  to: ReturnTo | undefined,
): Promise<string> {
  if (to === 'onboarding') return '/onboarding/brand';
  // admins connect from the brand's own Settings (opened through View as brand), which shows the result and the
  // profile picker; the admin brand pages don't
  if (v.role === 'admin') return brandId ? '/brand/settings?as=admin' : '/admin/sync';
  return '/brand/settings';
}

async function liveBrand(brandId: string) {
  const [b] = await db()
    .select({ id: brands.id, name: brands.name, region: brands.region, archivedAt: brands.archivedAt })
    .from(brands)
    .where(eq(brands.id, brandId))
    .limit(1);
  if (!b || b.archivedAt) throw new ActionError('That brand no longer exists.', 'not-found');
  return b;
}

/** Start consent: returns Amazon's consent URL and the state cookie's value (the caller sets the cookie). */
export async function startConnect(
  v: Actor,
  brandId: string,
  returnTo: ReturnTo,
  opts: { client?: AmazonClient; ip?: string | null; now?: Date } = {},
): Promise<{ url: string; cookieValue: string; maxAgeSec: number }> {
  if (v.role !== 'admin' && v.role !== 'brand') throw new ActionError("You don't have access to that.", 'forbidden');
  assertBrand(v as Viewer, brandId);
  const brand = await liveBrand(brandId);
  await limit('amazon-connect:' + v.userId, 10, 10 * 60);
  const client = opts.client ?? amazonClient();
  const { state, cookieValue } = await createState({ sessionId: v.sessionId, brandId, returnTo, now: opts.now });
  await db().transaction(async (tx) => {
    await audit(
      tx,
      v,
      {
        action: 'amazon.connect_start',
        entityType: 'amazon_connection',
        entityId: brandId,
        brandId,
        after: { returnTo },
      },
      opts.ip,
    );
  });
  return { url: client.authorizeUrl(brand.region, state, callbackUrl()), cookieValue, maxAgeSec: STATE_TTL_SEC };
}

/** the profile to keep: the saved one if Amazon still lists it, else the only one, else none (the person picks) */
function pickProfile(profiles: AmazonProfile[] | null, savedId: string | null): AmazonProfile | null {
  if (!profiles) return null;
  if (savedId) {
    const saved = profiles.find((p) => p.profileId === savedId);
    if (saved) return saved;
  }
  return profiles.length === 1 ? profiles[0] : null;
}

const profileColumns = (p: AmazonProfile | null, advertiserId: string | null) => ({
  profileId: p?.profileId ?? null,
  advertiserId: p ? advertiserId : null,
  profileName: p?.name ?? null,
  countryCode: p?.countryCode || null,
  currencyCode: p?.currencyCode || null,
  timezone: p?.timezone || null,
});

/** a single advertiser shows under its profile's name (Amazon gives names only when there's a choice) */
const named = (p: AmazonProfile, list: AdvertiserChoice[]) =>
  list.length === 1 ? [{ id: list[0].id, name: list[0].name === list[0].id ? p.name : list[0].name }] : list;

/** The callback's work, once the state checked out: exchange the code, store the tokens, settle the profile and its
    advertiser. A profile is saved only together with its advertiser; otherwise the person chooses (saveProfile). */
export async function completeConnect(
  v: Actor,
  brandId: string,
  code: string,
  opts: { client?: AmazonClient; ip?: string | null; now?: Date } = {},
): Promise<ConnectStatus> {
  assertBrand(v as Viewer, brandId);
  const brand = await liveBrand(brandId);
  const client = opts.client ?? amazonClient();
  const now = opts.now ?? new Date();

  let tokens;
  try {
    tokens = await client.exchangeCode(brand.region, code, callbackUrl());
  } catch (err) {
    if (err instanceof AmazonError) {
      console.warn(`[amazon] code exchange for brand ${brandId} failed: ${err.logLine()}`);
      return 'failed';
    }
    throw err;
  }
  if (!tokens.refreshToken) return 'failed';
  const call = { region: brand.region, accessToken: tokens.accessToken, brandId };

  let profiles: AmazonProfile[] | null = null;
  try {
    profiles = await client.listProfiles(call);
  } catch (err) {
    if (!(err instanceof AmazonError)) throw err;
    // the tokens are still good: the person can pick a profile once Amazon lists them
    console.warn(`[amazon] listing profiles for brand ${brandId} failed: ${err.logLine()}`);
  }

  const [saved] = await db()
    .select({ profileId: amazonConnections.profileId, advertiserId: amazonConnections.advertiserId })
    .from(amazonConnections)
    .where(eq(amazonConnections.brandId, brandId))
    .limit(1);
  const profile = pickProfile(profiles, saved?.profileId ?? null);
  const keptAdvertiser = profile && saved?.profileId === profile.profileId ? (saved.advertiserId ?? null) : null;
  let advertiserId: string | null = null;
  if (profile) {
    try {
      const found = await discoverAdvertisers(client, { ...call, profileId: profile.profileId });
      advertiserId = found.find((a) => a.id === keptAdvertiser)?.id ?? (found.length === 1 ? found[0].id : null);
    } catch (err) {
      if (!(err instanceof AmazonError)) throw err;
      // Amazon didn't answer: a reconnect keeps the advertiser it had; a new connection asks the person
      advertiserId = keptAdvertiser;
      console.warn(`[amazon] listing advertisers for brand ${brandId} failed: ${err.logLine()}`);
    }
  }
  // an advertiser another brand already holds is not taken over: the tokens are kept and the person told
  const taken = !!(profile && advertiserId && (await advertiserTaken(brandId, profile.profileId, advertiserId)));
  const settled = profile && advertiserId && !taken ? profile : null;

  const sealed = await sealTokens(brandId, tokens, now);
  try {
    await db().transaction(async (tx) => {
      const [before] = await tx
        .select({
          status: amazonConnections.status,
          profileId: amazonConnections.profileId,
          advertiserId: amazonConnections.advertiserId,
        })
        .from(amazonConnections)
        .where(eq(amazonConnections.brandId, brandId))
        .for('update');
      const values = {
        status: 'connected' as const,
        refreshTokenEnc: sealed.refreshTokenEnc!,
        accessTokenEnc: sealed.accessTokenEnc,
        accessTokenExpiresAt: sealed.accessTokenExpiresAt,
        connectedBy: v.userId,
        connectedAt: now,
        lastError: null,
        updatedAt: now,
        ...profileColumns(settled, advertiserId),
      };
      await tx
        .insert(amazonConnections)
        .values({ brandId, ...values })
        .onConflictDoUpdate({ target: amazonConnections.brandId, set: values });
      await audit(
        tx,
        v,
        {
          action: 'amazon.connect',
          entityType: 'amazon_connection',
          entityId: brandId,
          brandId,
          before: before
            ? { status: before.status, profileId: before.profileId, advertiserId: before.advertiserId }
            : null,
          after: { status: 'connected', profileId: values.profileId, advertiserId: values.advertiserId },
        },
        opts.ip,
      );
      if (settled) {
        await queueBrandLinks(tx, brandId, now);
        await queueManualSync(tx, brandId, 'connect', now);
      }
    });
  } catch (err) {
    // another brand saved the same advertiser between the check above and this write
    if (violatedUnique(err) === 'amazon_connections_advertiser_uq') return 'advertiser-taken';
    throw err;
  }
  if (taken) return 'advertiser-taken';
  if (settled) return 'connected';
  return profiles && profiles.length === 0 ? 'no-profile' : 'choose-profile';
}

export type ProfileChoice = AmazonProfile & {
  /** the advertisers in the profile; null when Amazon didn't list them (Attribution not set up there, or no
      answer). A profile with several needs `advertiser` chosen in saveAdvertiserProfile. */
  advertisers: AdvertiserChoice[] | null;
};

/** the eligible advertiser profiles on the brand's connected Amazon account, each with its advertisers, for the
    profile picker */
export async function listProfilesFor(
  v: Pick<Viewer, 'role' | 'brandIds'>,
  brandId: string,
  opts: { client?: AmazonClient } = {},
): Promise<ProfileChoice[]> {
  assertBrand(v as Viewer, brandId);
  return withSession(
    brandId,
    async (s) => {
      const call = { region: s.region, accessToken: s.accessToken, brandId };
      const out: ProfileChoice[] = [];
      for (const p of await s.client.listProfiles(call)) {
        let advertisers: AdvertiserChoice[] | null = null;
        try {
          advertisers = named(p, await discoverAdvertisers(s.client, { ...call, profileId: p.profileId }));
        } catch (err) {
          // a stale access token is withSession's to handle; anything else only blanks this profile's list
          if (!(err instanceof AmazonError) || (err.kind === 'auth' && err.status === 401)) throw err;
        }
        out.push({ ...p, advertisers });
      }
      return out;
    },
    opts,
  );
}

/** Save the profile the person picked and the advertiser in it that runs the brand. Both must be ones Amazon lists
    for the connected account; `advertiserId` may be left out when the profile has a single advertiser. */
export async function saveProfile(
  v: Actor,
  brandId: string,
  profileId: string,
  advertiserId: string | undefined,
  opts: { client?: AmazonClient; ip?: string | null; now?: Date } = {},
): Promise<{ profile: AmazonProfile; advertiser: AdvertiserChoice }> {
  assertBrand(v as Viewer, brandId);
  await liveBrand(brandId);
  let found: { profile: AmazonProfile; advertisers: AdvertiserChoice[] } | null;
  try {
    found = await withSession(
      brandId,
      async (s) => {
        const call = { region: s.region, accessToken: s.accessToken, brandId };
        const profile = (await s.client.listProfiles(call)).find((p) => p.profileId === profileId);
        if (!profile) return null;
        return { profile, advertisers: named(profile, await discoverAdvertisers(s.client, { ...call, profileId })) };
      },
      opts,
    );
  } catch (err) {
    if (err instanceof AmazonError && (err.kind === 'not-connected' || err.kind === 'revoked')) {
      throw new ActionError('Connect Amazon Ads first, then choose the profile.', 'conflict');
    }
    if (err instanceof AmazonError) {
      console.warn(`[amazon] saving a profile for brand ${brandId} failed: ${err.logLine()}`);
      throw new ActionError(
        "Amazon didn't list the advertisers on that profile (Amazon Attribution may not be set up there). Try again, or pick another profile.",
      );
    }
    throw err;
  }
  if (!found) throw new ActionError('That profile isn’t on the connected Amazon account. Pick one from the list.');
  const { profile, advertisers } = found;
  if (!advertisers.length) {
    throw new ActionError(
      'Amazon lists no Amazon Attribution advertiser on that profile yet. Open Amazon Attribution once in your Amazon Ads console (Measurement & reporting, then Amazon Attribution) so Amazon sets it up, then try again here, or pick another profile.',
    );
  }
  const advertiser = advertiserId
    ? advertisers.find((a) => a.id === advertiserId)
    : advertisers.length === 1
      ? advertisers[0]
      : undefined;
  if (advertiserId && !advertiser) {
    throw new ActionError('That advertiser isn’t on the chosen profile. Pick one from the list.');
  }
  if (!advertiser) throw new ActionError('Choose which advertiser in this profile runs the brand.');
  if (await advertiserTaken(brandId, profile.profileId, advertiser.id))
    throw new ActionError(ADVERTISER_TAKEN, 'conflict');

  const now = opts.now ?? new Date();
  try {
    await db().transaction(async (tx) => {
      const [before] = await tx
        .select({
          profileId: amazonConnections.profileId,
          advertiserId: amazonConnections.advertiserId,
          status: amazonConnections.status,
        })
        .from(amazonConnections)
        .where(eq(amazonConnections.brandId, brandId))
        .for('update');
      if (!before || (before.status !== 'connected' && before.status !== 'failed')) {
        throw new ActionError('Connect Amazon Ads first, then choose the profile.', 'conflict');
      }
      await tx
        .update(amazonConnections)
        .set({ ...profileColumns(profile, advertiser.id), updatedAt: now })
        .where(eq(amazonConnections.brandId, brandId));
      await audit(
        tx,
        v,
        {
          action: 'amazon.profile',
          entityType: 'amazon_connection',
          entityId: brandId,
          brandId,
          before: { profileId: before.profileId, advertiserId: before.advertiserId },
          after: { profileId: profile.profileId, advertiserId: advertiser.id, countryCode: profile.countryCode },
        },
        opts.ip,
      );
      if (before.profileId !== profile.profileId || before.advertiserId !== advertiser.id) {
        await queueBrandLinks(tx, brandId, now);
        await queueManualSync(tx, brandId, 'connect', now);
      }
    });
  } catch (err) {
    if (violatedUnique(err) === 'amazon_connections_advertiser_uq') throw new ActionError(ADVERTISER_TAKEN, 'conflict');
    throw err;
  }
  return { profile, advertiser };
}

/** forget the tokens and stop syncing; idempotent */
export async function disconnect(
  v: Actor,
  brandId: string,
  opts: { ip?: string | null; now?: Date } = {},
): Promise<void> {
  assertBrand(v as Viewer, brandId);
  const now = opts.now ?? new Date();
  await db().transaction(async (tx) => {
    const [before] = await tx
      .select({ status: amazonConnections.status, profileId: amazonConnections.profileId })
      .from(amazonConnections)
      .where(eq(amazonConnections.brandId, brandId))
      .for('update');
    if (!before || before.status === 'disconnected') return;
    await tx
      .update(amazonConnections)
      .set({
        status: 'disconnected',
        refreshTokenEnc: null,
        accessTokenEnc: null,
        accessTokenExpiresAt: null,
        lastError: null,
        updatedAt: now,
      })
      .where(eq(amazonConnections.brandId, brandId));
    await audit(
      tx,
      v,
      {
        action: 'amazon.disconnect',
        entityType: 'amazon_connection',
        entityId: brandId,
        brandId,
        before: { status: before.status, profileId: before.profileId },
        after: { status: 'disconnected' },
      },
      opts.ip,
    );
  });
}

/** "Retry now": queue a sync for the brand (one per 10 minutes, and a few per person per hour) */
export async function queueRetry(
  v: Actor,
  brandId: string,
  opts: { ip?: string | null; now?: Date } = {},
): Promise<void> {
  assertBrand(v as Viewer, brandId);
  const [conn] = await db()
    .select({ status: amazonConnections.status, profileId: amazonConnections.profileId })
    .from(amazonConnections)
    .where(eq(amazonConnections.brandId, brandId))
    .limit(1);
  if (!conn || (conn.status !== 'connected' && conn.status !== 'failed')) {
    throw new ActionError('Connect Amazon Ads again before syncing.', 'conflict');
  }
  if (!conn.profileId) throw new ActionError('Choose the advertiser profile before syncing.', 'conflict');
  await limit('amazon-retry:' + v.userId, 6, 60 * 60);
  const now = opts.now ?? new Date();
  await db().transaction(async (tx) => {
    await queueManualSync(tx, brandId, 'manual', now);
    await audit(
      tx,
      v,
      { action: 'amazon.sync_retry', entityType: 'amazon_connection', entityId: brandId, brandId },
      opts.ip,
    );
  });
}
