/* AIC Creator Platform: subscription hooks, signed events sent to the endpoint an admin sets (Settings, Subscriptions;
   platform setting 'subscriptions'), so AIC's billing system hears when brands and creators come and go.

   - emitEvent(tx, type, data) queues one event inside the caller's transaction, so it goes out only if the change was
     saved. Each event has its own id ("evt_..."), sent with every retry, so the receiver can ignore repeats.
   - The 'webhooks.deliver' job POSTs it as JSON with:
       X-AIC-Event-Id: evt_...       X-AIC-Event: brand.created
       X-AIC-Timestamp: 1765100000   (Unix seconds, at sending)
       X-AIC-Signature: v1=<hex HMAC-SHA256 of "<timestamp>.<raw body>" under the signing secret>
     A 2xx answer means delivered; anything else, a timeout (10 s) or a redirect retries with backoff (up to 8 tries).
   - The endpoint is read and checked again at sending (https, a public host name, the standard port), so a setting
     changed after the event was queued still can't point the server at an internal address.
   - The signing secret ("whsec_...") is made on first use, stored encrypted with the setting, and an admin can see or
     rotate it (lib/actions/webhooks.ts). */
import 'server-only';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '@/db/client';
import { audit } from './audit';
import { encryptSecret, newToken } from './crypto';
import { db } from './db';
import { enqueue, type JobHandler } from './jobs';
import { openPayload, sealPayload } from './payload';
import { getSetting, getSettingSecret, saveSetting } from './settings';
import type { Viewer } from './viewer';

export const WEBHOOK_JOB = 'webhooks.deliver';
export const EVENT_TYPES = [
  'brand.created',
  'brand.archived',
  'creator.activated',
  'statement.locked',
  'statement.paid',
  /** "Send a test event" on Settings: nothing changed, the endpoint is being checked */
  'endpoint.test',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export const SIGNATURE_HEADER = 'X-AIC-Signature';
export const TIMESTAMP_HEADER = 'X-AIC-Timestamp';
const TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 8;
const SECRET_CONTEXT = 'setting:subscriptions';

export interface WebhookEvent {
  id: string;
  type: EventType;
  /** ISO time the change happened */
  createdAt: string;
  data: Record<string, unknown>;
}

const eventSchema = z.object({
  id: z.string().regex(/^evt_[A-Za-z0-9_-]{16,64}$/),
  type: z.enum(EVENT_TYPES),
  createdAt: z.string().max(40),
  data: z.record(z.string(), z.unknown()),
});

/** Queue one event for the subscription endpoint, inside the caller's transaction. Does nothing when no endpoint
    is set. `data` should hold ids and the few fields a billing system needs (no secrets, no payout details). */
export async function emitEvent(tx: Tx, type: EventType, data: Record<string, unknown>): Promise<string | null> {
  const { endpointUrl } = await getSetting('subscriptions');
  if (!endpointUrl) return null;
  const event: WebhookEvent = { id: 'evt_' + newToken(18), type, createdAt: new Date().toISOString(), data };
  eventSchema.parse(event);
  await enqueue(WEBHOOK_JOB, await sealPayload(event), {
    tx,
    dedupeKey: 'webhook:' + event.id,
    maxAttempts: MAX_ATTEMPTS,
  });
  return event.id;
}

/* ---- the endpoint, checked again at sending (the same rules as publicHttpsUrl in lib/server/platform.ts) ---- */

/** the endpoint as a URL when it's https on a public host name on the standard port, else null */
export function publicEndpoint(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (
    /^\[?[0-9a-f:.]+\]?$/.test(host) ||
    !host.includes('.') ||
    /(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/.test(host)
  )
    return null;
  if (u.port && u.port !== '443') return null;
  return u;
}

/** true when an address is private, loopback, link-local, shared, multicast or reserved (IPv4 or IPv6) */
export function isPrivateAddress(ip: string): boolean {
  const a = ip.toLowerCase().replace(/^\[|\]$/g, '');
  const v4 = a.match(/^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [p, q] = [Number(v4[1]), Number(v4[2])];
    return (
      p === 0 ||
      p === 10 ||
      p === 127 ||
      p >= 224 ||
      (p === 100 && q >= 64 && q <= 127) ||
      (p === 169 && q === 254) ||
      (p === 172 && q >= 16 && q <= 31) ||
      (p === 192 && q === 168) ||
      (p === 192 && q === 0 && Number(v4[3]) === 0) ||
      (p === 198 && (q === 18 || q === 19))
    );
  }
  if (!a.includes(':')) return true; // not an address we understand: refuse
  return (
    a === '::' ||
    a === '::1' ||
    /^f[cd]/.test(a) ||
    /^fe[89ab]/.test(a) ||
    /^ff/.test(a) ||
    a.startsWith('64:ff9b:') ||
    a.startsWith('::ffff:')
  );
}

/** every address the host name resolves to is public. Where the host has no DNS module (Cloudflare Workers, which
    can't reach private networks anyway) the name check alone stands. */
async function resolvesPublic(host: string): Promise<boolean> {
  let lookup: typeof import('node:dns/promises').lookup;
  try {
    ({ lookup } = await import('node:dns/promises'));
  } catch {
    return true;
  }
  const found = await lookup(host, { all: true, verbatim: true });
  return found.length > 0 && found.every((f) => !isPrivateAddress(f.address));
}

/* ---- signing ---- */

const enc = new TextEncoder();

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return Buffer.from(await crypto.subtle.sign('HMAC', key, enc.encode(message))).toString('hex');
}

/** the X-AIC-Signature value for a body sent at `timestamp` (Unix seconds) */
export async function signPayload(secret: string, timestamp: number, body: string): Promise<string> {
  return 'v1=' + (await hmacHex(secret, timestamp + '.' + body));
}

/** What a receiver does (and what the docs show): recompute the signature over the raw body and compare in constant
    time, refusing timestamps more than `toleranceSec` from now (stops replays). */
export async function verifySignature(
  secret: string,
  header: { signature: string | null; timestamp: string | null },
  body: string,
  opts: { toleranceSec?: number; now?: number } = {},
): Promise<boolean> {
  const ts = Number(header.timestamp);
  if (!header.signature || !Number.isInteger(ts)) return false;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > (opts.toleranceSec ?? 300)) return false;
  const expected = await signPayload(secret, ts, body);
  const got = header.signature.trim();
  if (got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

/* ---- the signing secret ---- */

const newSecret = () => 'whsec_' + newToken(32);

/** The signing secret, made and stored on first use. Two runners making one at once both end up with the first one
    saved (the insert only fills an empty slot). */
export async function getSigningSecret(): Promise<string> {
  const saved = await getSettingSecret('subscriptions');
  if (saved) return saved;
  const sealed = await encryptSecret(newSecret(), SECRET_CONTEXT);
  await db().execute(sql`
    insert into platform_settings (key, value, value_enc, updated_at)
    values ('subscriptions', ${JSON.stringify({ endpointUrl: '' })}::jsonb, ${sealed}, now())
    on conflict (key) do update set value_enc = excluded.value_enc
    where platform_settings.value_enc is null`);
  const stored = await getSettingSecret('subscriptions');
  if (!stored) throw new Error('signing secret could not be stored');
  return stored;
}

/** A new signing secret, replacing the old one at once (events queued before it are signed with the new one when
    they go out). Audited without the secret. */
export async function rotateSigningSecret(actor: Viewer): Promise<string> {
  const secret = newSecret();
  const current = await getSetting('subscriptions');
  await db().transaction(async (tx) => {
    await saveSetting(tx, 'subscriptions', current, { secret, userId: actor.userId });
    await audit(tx, actor, {
      action: 'settings.subscriptions_secret',
      entityType: 'setting',
      entityId: 'subscriptions',
      after: { secret: 'rotated' },
    });
  });
  return secret;
}

/** For an admin: the signing secret (made if there is none yet). Each look is audited, without the secret. */
export async function revealSigningSecret(actor: Viewer): Promise<string> {
  const secret = await getSigningSecret();
  await db().transaction(async (tx) => {
    await audit(tx, actor, {
      action: 'settings.subscriptions_secret_view',
      entityType: 'setting',
      entityId: 'subscriptions',
    });
  });
  return secret;
}

/* ---- delivery ---- */

/** POST one event; throws on anything but a 2xx so the queue retries it */
export async function deliverEvent(
  event: WebhookEvent,
  opts: { fetch?: typeof fetch; now?: number } = {},
): Promise<void> {
  const { endpointUrl } = await getSetting('subscriptions');
  if (!endpointUrl) return; // the endpoint was removed: nothing to send to
  const url = publicEndpoint(endpointUrl);
  if (!url) throw new Error('the subscription endpoint is not a public https URL');
  // the name may be public while it points at a private address: resolve it before sending (tests pass their own fetch)
  if (!opts.fetch && !(await resolvesPublic(url.hostname)))
    throw new Error('the subscription endpoint resolves to a private address');
  const secret = await getSigningSecret();
  const body = JSON.stringify({ id: event.id, type: event.type, createdAt: event.createdAt, data: event.data });
  const timestamp = Math.floor((opts.now ?? Date.now()) / 1000);
  const res = await (opts.fetch ?? fetch)(url.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'AIC-Webhooks/1',
      'X-AIC-Event': event.type,
      'X-AIC-Event-Id': event.id,
      [TIMESTAMP_HEADER]: String(timestamp),
      [SIGNATURE_HEADER]: await signPayload(secret, timestamp, body),
    },
    body,
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // the answer's body is never read or stored: only its status matters
  await res.body?.cancel().catch(() => {});
  if (res.status < 200 || res.status >= 300) throw new Error('the subscription endpoint answered ' + res.status);
}

export const WEBHOOK_JOBS: Record<string, JobHandler> = {
  [WEBHOOK_JOB]: async (payload) => {
    const event = eventSchema.parse(await openPayload<WebhookEvent>(payload));
    await deliverEvent(event);
  },
};

/** "Send a test event" (Settings, Subscriptions): one signed endpoint.test event, sent now rather than queued, so the
    screen can say whether the endpoint took it. Answers a sentence for the screen, never the endpoint's own words. */
export async function sendTestEvent(): Promise<string> {
  const { endpointUrl } = await getSetting('subscriptions');
  if (!endpointUrl) return 'Save an endpoint URL first.';
  const event: WebhookEvent = {
    id: 'evt_' + newToken(18),
    type: 'endpoint.test',
    createdAt: new Date().toISOString(),
    data: { message: 'A test event from the AIC Creator Platform. Nothing changed.' },
  };
  eventSchema.parse(event);
  try {
    await deliverEvent(event);
    return 'Test event delivered: your endpoint answered with success.';
  } catch (err) {
    const m = err instanceof Error ? err.message : '';
    const status = /answered (\d{3})/.exec(m)?.[1];
    return status
      ? 'Your endpoint answered ' + status + '. It must answer with a 2xx status.'
      : /private address|public https/.test(m)
        ? 'That endpoint isn’t a public https address.'
        : 'The test event couldn’t be delivered. Check the endpoint URL and that it’s reachable.';
  }
}
