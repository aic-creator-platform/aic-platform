/* AIC Creator Platform: background jobs, kept in Postgres.
   - enqueue() adds a job (inside the caller's transaction when given one, so a job exists only if its change was
     saved). A dedupe key makes "send this once" work: a second enqueue with the same key is ignored.
   - runDueJobs() claims due jobs with FOR UPDATE SKIP LOCKED (two runners never take the same job), runs each
     handler, and on failure retries with backoff (1, 2, 4... minutes, up to an hour) until maxAttempts.
   - It runs after a request that queued work (kick(), through Next's after()) and every few minutes from the
     scheduler (/api/cron/jobs), which also picks up anything a crash left half-done.
   Payloads holding personal data or links are sealed (lib/server/payload.ts) and emptied once the job is done. */
import 'server-only';
import { sql } from 'drizzle-orm';
import { after } from 'next/server';
import { cache } from 'react';
import type { Tx } from '@/db/client';
import { jobs } from '@/db/schema';
import { safeErrorMessage } from './action';
import { db } from './db';

export type JobHandler = (payload: Record<string, unknown>, ctx: { jobId: number }) => Promise<void>;

/** the quick kinds a request may run on its way out (kick); everything else waits for the scheduler */
const QUICK_KINDS = ['email.send', 'discord.send', 'amazon.links'];

export async function enqueue(
  kind: string,
  payload: Record<string, unknown>,
  opts: { tx?: Tx; runAt?: Date; dedupeKey?: string; maxAttempts?: number } = {},
): Promise<void> {
  const q = opts.tx ?? db();
  await q
    .insert(jobs)
    .values({
      kind,
      payload,
      runAt: opts.runAt ?? new Date(),
      dedupeKey: opts.dedupeKey ?? null,
      maxAttempts: opts.maxAttempts ?? 5,
    })
    .onConflictDoNothing({ target: jobs.dedupeKey });
}

/* one kick per request, however many emails it queued (a bulk lock can queue thousands) */
const kickedThisRequest = cache(() => ({ done: false }));

/** run due email and Discord jobs once this response has been sent (a no-op outside a request). Long jobs (syncs,
    statement runs) only ever run from the scheduler, never off a visitor's request. */
export function kick() {
  try {
    const flag = kickedThisRequest();
    if (flag.done) return;
    // Cloudflare gives work after the response 30 seconds (waitUntil): stop claiming after 10, so the job in hand
    // can finish; whatever is left runs from the scheduler within 5 minutes
    after(async () => {
      await runDueJobs({ limit: 25, kinds: QUICK_KINDS, budgetMs: 10_000 });
    });
    flag.done = true;
  } catch {
    // not inside a request (scripts, tests): the scheduler will run them
  }
}

type Claimed = { id: number; kind: string; payload: Record<string, unknown>; attempts: number; max_attempts: number };

/** Run due jobs: sign-in emails and links people are waiting for first, then syncs and statements, then everything
    else, each oldest first, so a bulk send never holds up a password reset. They are claimed one at a time, so a run with a time budget stops claiming once the
    budget is spent and leaves the rest queued for the next run, instead of holding them locked while the host cuts
    the request off (the scheduler's call has seconds, not minutes). */
export async function runDueJobs({
  limit = 25,
  kinds,
  budgetMs,
}: { limit?: number; kinds?: string[]; budgetMs?: number } = {}): Promise<{
  ran: number;
  failed: number;
}> {
  const started = Date.now();
  const d = db();
  // a job left 'running' past its lease belongs to a runner that died: put it back in the queue (long kinds such as
  // syncs get 30 minutes; handlers are written so running twice does no harm). That counts as a failed attempt, with
  // the same backoff and limit, so a job that kills its run every time (a Worker CPU or memory limit) ends as failed
  // instead of being retried, first in line, forever.
  await d.execute(
    sql`update jobs set
          status = case when attempts >= max_attempts then 'failed'::job_status else 'queued'::job_status end,
          finished_at = case when attempts >= max_attempts then now() else finished_at end,
          locked_at = null,
          last_error = 'the run stopped before this job finished',
          run_at = now() + make_interval(mins => least(60, power(2, greatest(0, attempts - 1)))::int)
        where status = 'running'
        and locked_at < now() - case when kind in ('email.send', 'discord.send', 'amazon.links') then interval '10 minutes' else interval '30 minutes' end`,
  );
  const kindFilter = kinds?.length
    ? sql`and kind in (${sql.join(
        kinds.map((k) => sql`${k}`),
        sql`, `,
      )})`
    : sql``;
  const claimOne = async () =>
    (
      (await d.execute(sql`
        update jobs set status = 'running', locked_at = now(), attempts = attempts + 1
        where id in (
          select id from jobs where status = 'queued' and run_at <= now() ${kindFilter}
          order by case
              when payload->>'urgent' = 'true' or kind = 'amazon.links' then 0
              when kind in ('amazon.sync', 'amazon.links-brand', 'statements.recompute') then 1
              else 2 end, run_at
          limit 1 for update skip locked
        )
        returning id, kind, payload, attempts, max_attempts`)) as unknown as Claimed[]
    )[0];

  // loaded here, not at the top, because the handlers import modules that queue jobs themselves
  const { JOB_HANDLERS } = await import('./job-handlers');
  let failed = 0;
  let ran = 0;
  while (ran < limit && (budgetMs === undefined || Date.now() - started < budgetMs)) {
    const job = await claimOne();
    if (!job) break;
    ran++;
    const handler = JOB_HANDLERS[job.kind];
    try {
      if (!handler) throw new Error('no handler for job kind ' + job.kind);
      await handler(job.payload, { jobId: job.id });
      await d.execute(
        sql`update jobs set status = 'done', finished_at = now(), locked_at = null, last_error = null,
            payload = case when payload ? 'sealed' then '{}'::jsonb else payload end where id = ${job.id}`,
      );
    } catch (err) {
      failed++;
      const message = safeErrorMessage(err);
      const last = job.attempts >= job.max_attempts;
      const backoffMin = Math.min(60, 2 ** Math.max(0, job.attempts - 1));
      await d.execute(
        last
          ? sql`update jobs set status = 'failed', finished_at = now(), locked_at = null, last_error = ${message} where id = ${job.id}`
          : sql`update jobs set status = 'queued', locked_at = null, last_error = ${message},
                run_at = now() + make_interval(mins => ${backoffMin}) where id = ${job.id}`,
      );
      console.error(`[jobs] ${job.kind} #${job.id} failed (attempt ${job.attempts}): ${message}`);
    }
  }
  return { ran, failed };
}

/** keep finished jobs for 30 days (failed ones stay until someone looks) */
export async function pruneJobs(): Promise<void> {
  await db().execute(sql`delete from jobs where status = 'done' and finished_at < now() - interval '30 days'`);
}
