/* AIC Creator Platform: the shape every server action follows.
   runAction() checks the form's fields against a Zod schema, runs the action, and turns every failure into an answer
   the screen can show: the schema's message for bad input, an ActionError's own message, or a generic line for
   anything unexpected (logged on the server by action name only, never with the submitted values). Next's
   redirect() and notFound() pass through. */
import 'server-only';
import { MAX_RATE_BPS } from '@/db/schema';
import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { z } from 'zod';
import { ActionError } from './viewer';

export type Fields = Record<string, string | string[]>;

/* Actions that add, change or remove something an open screen lists: once one succeeds, the page re-reads its data,
   so a new campaign, brand, invite or rule shows without a manual refresh. Lookups, sign-in steps and the one-time
   token flows (invites, onboarding) are left out on purpose: re-reading a page whose link was just used would
   replace its "done" step with "this link has expired". */
const REFRESHES = new Set([
  'addBrand',
  'approveApplication',
  'declineApplication',
  'createCampaign',
  'updateCampaign',
  'updateBrand',
  'setUserActive',
  'setCreatorActive',
  'removeFromCampaign',
  'removeTeammate',
  'answerInvite',
  'saveMoneySettings',
  'setBrandArchived',
  'setCampaignState',
  'inviteCreators',
  'inviteUser',
  'inviteTeammate',
  'setAccessRequest',
  'createInviteLink',
  'revokeInviteLink',
  'revokeApiKey',
  'rotateWebhookSecret',
  'saveCommissionRule',
  'saveDiscordSettings',
  'saveSubscriptionEndpoint',
  'saveSyncAlerts',
  'saveWhiteLabel',
  'saveAmazonPublishers',
  'saveAdvertiserProfile',
  'disconnectAmazonAds',
  'retrySync',
  'importAmazonCsv',
  'removeReportRecipient',
  'disconnectMetaLogin',
  'saveProfile',
]);
export type Answer<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };

export async function runAction<S extends z.ZodType, R extends object | void>(
  name: string,
  schema: S,
  fields: unknown,
  fn: (input: z.infer<S>) => Promise<R>,
): Promise<Answer<R extends object ? R : object>> {
  const parsed = schema.safeParse(fields ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    // our own messages read as sentences; zod's built-in wording ("Invalid input: expected string, received
    // undefined", "Invalid option: ...") never reaches a person
    const raw =
      !issue?.message || /^Invalid (input|option)|^Too (small|big)|^Expected|received undefined/i.test(issue.message);
    return { ok: false, error: raw ? 'Check the form and try again.' : issue.message };
  }
  try {
    const result = await fn(parsed.data);
    if (REFRESHES.has(name)) {
      try {
        revalidatePath('/', 'layout');
      } catch {
        // outside a request (scripts, tests) there's no page to refresh
      }
    }
    return { ok: true, ...((result ?? {}) as R extends object ? R : object) };
  } catch (err) {
    unstable_rethrow(err);
    if (err instanceof ActionError) return { ok: false, error: err.userMessage };
    if (isUniqueViolation(err)) return { ok: false, error: 'That already exists.' };
    console.error(`[action] ${name} failed: ${safeErrorMessage(err)}`);
    return { ok: false, error: 'Something went wrong. Try again in a moment.' };
  }
}

export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === '23505' || e?.cause?.code === '23505';
}

/* ---- field helpers: form fields arrive as strings, or lists of strings for repeated names ---- */

/** a required line of text */
export const text = (max = 200, message = 'Fill this in.') =>
  z.string().trim().min(1, message).max(max, 'That’s too long.');
/** optional text: empty becomes undefined */
export const optText = (max = 2000) =>
  z
    .string()
    .trim()
    .max(max, 'That’s too long.')
    .optional()
    .transform((v) => (v ? v : undefined));
export const email = (message = 'Enter a valid email.') =>
  z.string().trim().toLowerCase().pipe(z.email(message).max(254, message));
/** one value or several (checkbox groups) as a list */
export const list = <T extends z.ZodType>(item: T) =>
  z.preprocess((v) => (v === undefined || v === '' ? [] : Array.isArray(v) ? v : [v]), z.array(item));
/** a checkbox: present means on */
export const checkbox = z.preprocess((v) => v === 'on' || v === 'true' || v === '1' || v === true, z.boolean());
/** "12.5" as 1250 hundredths, from the digits themselves (no floating point) */
function hundredths(v: string): number {
  const neg = v.startsWith('-');
  const [whole, frac = ''] = v.replace(/^-/, '').split('.');
  const n = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return neg ? -n : n;
}

/** a percentage typed by a person ("12.5") as basis points (1250) */
export const percentBps = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Use a number like 12.5.')
  .transform(hundredths)
  .refine((n) => n >= 0 && n <= MAX_RATE_BPS, 'Use a number from 0 to 150.');
/** dollars typed by a person ("1,250.00", "$400") as cents */
export const dollarsCents = z
  .string()
  .trim()
  .transform((v) => v.replace(/[$,\s]/g, '').replace(/^−/, '-'))
  .pipe(z.string().regex(/^-?\d{1,9}(\.\d{1,2})?$/, 'Use an amount like 400 or 12.50.'))
  .transform(hundredths);
/** a real calendar date, YYYY-MM-DD (2026-02-30 is refused, not rolled over to March) */
export const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31.')
  .refine((v) => {
    const d = new Date(v + 'T00:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'That date doesn’t exist.');
export const uuid = z.uuid('That record no longer exists.');

/** An error's message safe to log or store: Drizzle's "Failed query: ... params: ..." carries the bound values
    (emails, ciphertext), so take the database's own message from the cause, and drop anything after "params:". */
export function safeErrorMessage(err: unknown): string {
  const e = err as { message?: string; cause?: { message?: string; code?: string } };
  const raw = e?.cause?.message ?? e?.message ?? String(err);
  return raw
    .split(/\s*params:/i)[0]
    .replace(/Failed query:[\s\S]*/i, 'database query failed')
    .slice(0, 300);
}
