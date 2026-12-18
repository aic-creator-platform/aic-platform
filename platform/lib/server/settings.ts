/* AIC Creator Platform: platform settings (white-label, Discord, subscription hooks, sync alerts), one row per key in
   platform_settings. Each key has a schema; the public part is stored as JSON, secrets (webhook URLs, signing
   secrets) encrypted in value_enc and never sent to the browser whole. */
import 'server-only';
import { eq } from 'drizzle-orm';
import { cache } from 'react';
import { z } from 'zod';
import type { Tx } from '@/db/client';
import { platformSettings } from '@/db/schema';
import { decryptSecret, encryptSecret } from './crypto';
import { db } from './db';

/** Discord's webhook URLs only (https, discord.com and its subdomains), so a saved URL can never point the server
    at another host or an internal address. */
export const discordWebhookUrl = z
  .string()
  .trim()
  .regex(
    /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{5,25}\/[A-Za-z0-9_-]{20,100}$/,
    'Paste the webhook URL from Discord: Server settings, Integrations, Webhooks, Copy webhook URL.',
  );

const hexColour = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #0E1752.');

export const SETTINGS = {
  discord: z.object({ onApplication: z.boolean(), onStep: z.boolean(), onSyncFail: z.boolean().default(true) }),
  'white-label': z.object({
    productName: z.string().trim().min(1).max(60),
    shortName: z.string().trim().min(1).max(12),
    logoFile: z.string().trim().max(200),
    main: hexColour,
    accent: hexColour,
  }),
  subscriptions: z.object({ endpointUrl: z.string().max(500) }),
  'sync-alerts': z.object({ enabled: z.boolean(), recipients: z.array(z.email()).max(20) }),
  /** the commission maths (lib/server/money): which sales commission is paid on (client-needs item 4), how many
      days after a month turns final it may lock (item 5), and the timezone "today" is read in (item 15) */
  money: z.object({
    base: z.enum(['promoted', 'total']).default('promoted'),
    lockAfterDays: z.number().int().min(0).max(60).default(14),
    timezone: z
      .string()
      .max(64)
      .refine((tz) => {
        try {
          new Intl.DateTimeFormat('en-US', { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'Use a timezone like UTC or America/Los_Angeles.')
      .default('UTC'),
  }),
  /** the Amazon Attribution publisher each placement's links are tagged to (ids from GET /attribution/publishers);
      an empty id means not chosen yet */
  amazon: z.object({
    publishers: z.object({
      manychat: z.string().regex(/^[A-Za-z0-9_-]{0,64}$/),
      'link-in-bio': z.string().regex(/^[A-Za-z0-9_-]{0,64}$/),
      'facebook-bio-button': z.string().regex(/^[A-Za-z0-9_-]{0,64}$/),
      /** empty: the growth link uses ManyChat's publisher (saved settings from before it existed read as empty) */
      'manychat-growth': z
        .string()
        .regex(/^[A-Za-z0-9_-]{0,64}$/)
        .default(''),
    }),
  }),
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTINGS)[K]>;

export const DEFAULTS: { [K in SettingKey]: SettingValue<K> } = {
  discord: { onApplication: true, onStep: true, onSyncFail: true },
  'white-label': {
    productName: 'AIC Creator Platform',
    shortName: 'AIC',
    logoFile: 'aic-mark-512.png',
    main: '#0E1752',
    accent: '#1093FF',
  },
  subscriptions: { endpointUrl: '' },
  'sync-alerts': { enabled: true, recipients: [] },
  money: { base: 'promoted', lockAfterDays: 14, timezone: 'UTC' },
  amazon: { publishers: { manychat: '', 'link-in-bio': '', 'facebook-bio-button': '', 'manychat-growth': '' } },
};

/* one read per key per request: a page's loaders each ask for the money settings, and every round trip to a hosted
   database costs. Outside a request (jobs, scripts, tests) cache() doesn't memoise and every call reads. */
const readsThisRequest = cache(() => new Map<string, Promise<unknown>>());

export function getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
  const memo = readsThisRequest();
  const hit = memo.get(key) as Promise<SettingValue<K>> | undefined;
  if (hit) return hit;
  const read = readSetting(key);
  memo.set(key, read);
  read.catch(() => memo.delete(key));
  return read;
}

async function readSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
  const [row] = await db().select().from(platformSettings).where(eq(platformSettings.key, key)).limit(1);
  if (!row) return DEFAULTS[key];
  const parsed = SETTINGS[key].safeParse(row.value);
  return parsed.success ? (parsed.data as SettingValue<K>) : DEFAULTS[key];
}

/** the decrypted secret for a key, or null when none is saved */
export async function getSettingSecret(key: SettingKey): Promise<string | null> {
  const [row] = await db()
    .select({ valueEnc: platformSettings.valueEnc })
    .from(platformSettings)
    .where(eq(platformSettings.key, key))
    .limit(1);
  return row?.valueEnc ? decryptSecret(row.valueEnc, 'setting:' + key) : null;
}

export async function saveSetting<K extends SettingKey>(
  tx: Tx,
  key: K,
  value: SettingValue<K>,
  opts: { secret?: string | null; userId: string },
): Promise<void> {
  const parsed = SETTINGS[key].parse(value);
  const valueEnc =
    opts.secret === undefined ? undefined : opts.secret ? await encryptSecret(opts.secret, 'setting:' + key) : null;
  await tx
    .insert(platformSettings)
    .values({ key, value: parsed, valueEnc: valueEnc ?? null, updatedBy: opts.userId, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: {
        value: parsed,
        ...(valueEnc === undefined ? {} : { valueEnc }),
        updatedBy: opts.userId,
        updatedAt: new Date(),
      },
    });
  // the page this action re-renders must read the new value, not the one cached earlier in the request
  readsThisRequest().delete(key);
}

/** "https://discord.com/api/webhooks/1234…/••••", for showing a saved URL without exposing its token */
export function maskWebhook(url: string): string {
  const m = /^(https:\/\/[^/]+\/api\/webhooks\/\d+)\//.exec(url);
  return m ? m[1] + '/••••••••' : '••••••••';
}
