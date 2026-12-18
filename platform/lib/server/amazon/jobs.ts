/* AIC Creator Platform: the Amazon background jobs and their schedule.

   - 'amazon.sync' { brandId, trigger }: sync one brand (sync.ts). A temporary failure (Amazon throttling or a
     server error) is retried by the queue with backoff; the alert goes out only when the last attempt fails.
   - 'amazon.links' { campaignId, creatorId }: make a creator's missing links (links.ts).
   - 'amazon.links-brand' { brandId }: make every waiting link for a brand (after it connects).

   scheduleAmazon(now) runs every few minutes from the scheduler: it queues one sync per connected brand in each
   4-hour slot of the UTC day (00:00, 04:00, … 20:00) and one link sweep per brand per day (the dedupe keys hold the
   slot or the date, so repeat calls add nothing). Amazon publishes a day's clicks some hours after that day ends in
   the profile's timezone, so a sync every 4 hours picks them up the same day instead of a day later.
   queueManualSync() is the "Retry now" path: its dedupe key holds a 10-minute bucket, so repeated clicks queue one
   sync, not a hundred. */
import 'server-only';
import { and, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '@/db/client';
import { amazonConnections, brands, jobs } from '@/db/schema';
import { db } from '../db';
import { enqueue, type JobHandler } from '../jobs';
import { alertAmazonProblem } from './alerts';
import { ensureBrandLinks, ensureLinks } from './links';
import { ARCHIVED_SYNC_DAYS, syncBrand } from './sync';

export const SYNC_ATTEMPTS = 4;
/** the scheduled sync runs once per brand in each slot of this many hours, counted from 00:00 UTC */
export const SYNC_EVERY_HOURS = 4;
const MANUAL_BUCKET_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
/** no good sync for this long means something is wrong, even when no run says so (two and a half slots) */
export const STALE_SYNC_HOURS = 10;

const brandPayload = z.object({ brandId: z.uuid(), trigger: z.enum(['daily', 'manual', 'connect']).optional() });
const linkPayload = z.object({ campaignId: z.uuid(), creatorId: z.uuid() });

/** is this the job's last try (the queue gives up after it)? */
async function isLastAttempt(jobId: number): Promise<boolean> {
  const [j] = await db()
    .select({ attempts: jobs.attempts, max: jobs.maxAttempts })
    .from(jobs)
    .where(eq(jobs.id, jobId))
    .limit(1);
  return !j || j.attempts >= j.max;
}

export const AMAZON_JOBS: Record<string, JobHandler> = {
  'amazon.sync': async (payload, { jobId }) => {
    const p = brandPayload.parse(payload);
    const result = await syncBrand(p.brandId, {
      trigger: p.trigger ?? 'daily',
      finalAttempt: await isLastAttempt(jobId),
    });
    // thrown so the queue tries again later; the message is the sync's own safe text
    if (result.retry) throw new Error(result.message);
  },
  'amazon.links': async (payload) => {
    const p = linkPayload.parse(payload);
    const r = await ensureLinks(db(), p.campaignId, p.creatorId);
    if (r.status === 'amazon-error') throw new Error(r.message);
  },
  'amazon.links-brand': async (payload) => {
    const p = brandPayload.parse(payload);
    const r = await ensureBrandLinks(p.brandId);
    // thrown so the queue tries again soon, instead of leaving creators without links until tomorrow's sweep
    if (r.problems) throw new Error('Amazon couldn’t make every link.');
  },
};

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
/** the sync slot `d` falls in, as its UTC date and start hour: "2031-03-01T08" */
const slotOf = (d: Date) =>
  dayOf(d) + 'T' + String(Math.floor(d.getUTCHours() / SYNC_EVERY_HOURS) * SYNC_EVERY_HOURS).padStart(2, '0');

/** queue whatever Amazon work is due at `now` (called every few minutes by the scheduler; must be idempotent) */
export async function scheduleAmazon(now: Date): Promise<void> {
  const day = dayOf(now);
  const slot = slotOf(now);
  const due = await db()
    .select({ brandId: amazonConnections.brandId })
    .from(amazonConnections)
    .innerJoin(brands, eq(brands.id, amazonConnections.brandId))
    .where(
      and(
        inArray(amazonConnections.status, ['connected', 'failed']),
        isNotNull(amazonConnections.profileId),
        // an archived brand keeps syncing until the last clicks' sales are final: creators are owed them
        or(isNull(brands.archivedAt), gt(brands.archivedAt, new Date(now.getTime() - ARCHIVED_SYNC_DAYS * DAY_MS))),
      ),
    );
  if (!due.length) return;
  // two inserts in all, whatever the number of brands; the dedupe keys make repeat calls do nothing
  const rows = due.flatMap(({ brandId }) => [
    {
      kind: 'amazon.sync',
      payload: { brandId, trigger: 'daily' },
      dedupeKey: `amazon.sync:${brandId}:${slot}`,
      maxAttempts: SYNC_ATTEMPTS,
      runAt: now,
    },
    {
      kind: 'amazon.links-brand',
      payload: { brandId },
      dedupeKey: `amazon.links-brand:${brandId}:${day}`,
      maxAttempts: 3,
      runAt: now,
    },
  ]);
  await db().insert(jobs).values(rows).onConflictDoNothing({ target: jobs.dedupeKey });
}

/** Tells the AIC team when a connected brand has had no good sync for too long. A failed sync tells them itself; this
    is for the ones that never got to: a run the host stopped part-way, or runs that never started. Once a day a
    brand (alerts.ts). */
export async function alertStaleSyncs(now: Date): Promise<void> {
  const stale = await db()
    .select({ brandId: brands.id, brandName: brands.name, lastGoodSyncAt: amazonConnections.lastGoodSyncAt })
    .from(amazonConnections)
    .innerJoin(brands, eq(brands.id, amazonConnections.brandId))
    .where(
      and(
        inArray(amazonConnections.status, ['connected', 'failed']),
        isNotNull(amazonConnections.profileId),
        isNull(brands.archivedAt),
        // counted from the last good sync, or from connecting for a brand that has never had one
        lt(
          sql`coalesce(${amazonConnections.lastGoodSyncAt}, ${amazonConnections.connectedAt})`,
          new Date(now.getTime() - STALE_SYNC_HOURS * 3_600_000).toISOString(),
        ),
      ),
    );
  for (const s of stale) {
    await db().transaction((tx) =>
      alertAmazonProblem(tx, {
        ...s,
        kind: 'sync-failed',
        message: `No figures from Amazon for over ${STALE_SYNC_HOURS} hours. They normally arrive every ${SYNC_EVERY_HOURS}.`,
        now,
      }),
    );
  }
}

/** queue a sync now ("Retry now", or right after connecting), at most one per brand per 10 minutes */
export async function queueManualSync(
  tx: Tx,
  brandId: string,
  trigger: 'manual' | 'connect',
  now = new Date(),
): Promise<void> {
  const bucket = Math.floor(now.getTime() / MANUAL_BUCKET_MS);
  await enqueue(
    'amazon.sync',
    { brandId, trigger },
    { tx, dedupeKey: `amazon.sync:${brandId}:${trigger}:${bucket}`, maxAttempts: SYNC_ATTEMPTS },
  );
}

/** queue the link sweep for a brand (after it connects or chooses a profile) */
export async function queueBrandLinks(tx: Tx, brandId: string, now = new Date()): Promise<void> {
  const bucket = Math.floor(now.getTime() / MANUAL_BUCKET_MS);
  await enqueue(
    'amazon.links-brand',
    { brandId },
    { tx, dedupeKey: `amazon.links-brand:${brandId}:${bucket}`, maxAttempts: 3 },
  );
}

/** is a sync for this brand queued or running right now? (for the "Retry now" button's state) */
export async function syncPending(brandId: string): Promise<boolean> {
  const rows = await db().execute(
    sql`select 1 from jobs where kind = 'amazon.sync' and status in ('queued', 'running')
        and payload->>'brandId' = ${brandId} limit 1`,
  );
  return (rows as unknown as unknown[]).length > 0;
}
