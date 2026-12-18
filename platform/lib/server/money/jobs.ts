/* AIC Creator Platform: the money background jobs and their schedule. "Today" is always the money timezone's.
   - 'statements.recompute' (payload { month: "2026-11", brandId?: uuid, cause? }) reworks a month's open and final
     statements, for every brand or one. A month that hasn't started yet is skipped. Running it twice does no harm.
   - 'statements.notify' (payload { event, statementIds }) emails creators after a lock or a payout
     (lib/server/money/notices.ts).
   - scheduleMoney() queues the current and previous month once a day, after 07:00 UTC.
   - queueStatementRecompute() is for the Amazon sync and rule changes: rework one brand's months. */
import 'server-only';
import { z } from 'zod';
import type { Tx } from '@/db/client';
import { enqueue, type JobHandler } from '../jobs';
import { getMoneySettings } from './config';
import { addDays, isMonthKey, isRealDate, monthOf, parseMonth, shiftMonth, todayIn } from './dates';
import { NOTIFY_JOB, sendStatementNotices } from './notices';
import { computeMonth } from './statements';
import { isUuid } from './sqlx';

export const RECOMPUTE_JOB = 'statements.recompute';
export { NOTIFY_JOB };
/** the scheduler queues the daily recompute from this hour (UTC), after the morning Amazon sync has had its go */
export const RECOMPUTE_HOUR_UTC = 7;
/** a sync or rule change reworks at most this many months back (older statements are long locked) */
export const MAX_MONTHS_BACK = 24;

const payloadSchema = z.object({
  month: z.string().refine(isMonthKey, 'not a month'),
  brandId: z.string().refine(isUuid, 'not a brand id').optional(),
  cause: z.string().max(40).optional(),
});

export const MONEY_JOBS: Record<string, JobHandler> = {
  [RECOMPUTE_JOB]: async (payload) => {
    const p = payloadSchema.parse(payload);
    const settings = await getMoneySettings();
    const today = todayIn(settings.timezone);
    if (parseMonth(p.month).first > today) {
      console.info(`[money] ${p.month} hasn't started yet: skipped`);
      return;
    }
    const r = await computeMonth(p.month, {
      today,
      settings,
      brandIds: p.brandId ? [p.brandId] : undefined,
      cause: p.cause ?? (p.brandId ? 'sync' : 'schedule'),
    });
    console.info(
      `[money] ${p.month}${p.brandId ? ' (one brand)' : ''}: ${r.statements} statements (${r.created} new), ${r.skipped} left as they are, ${r.ms} ms`,
    );
  },
  [NOTIFY_JOB]: async (payload, { jobId }) => {
    await sendStatementNotices(payload, jobId);
  },
};

/** queue whatever money work is due at `now` (called every few minutes by the scheduler; must be idempotent) */
export async function scheduleMoney(now: Date): Promise<void> {
  if (now.getUTCHours() < RECOMPUTE_HOUR_UTC) return;
  const { timezone } = await getMoneySettings();
  const today = todayIn(timezone, now);
  const current = monthOf(today);
  for (const month of [current, shiftMonth(current, -1)]) {
    await enqueue(RECOMPUTE_JOB, { month, cause: 'schedule' }, { dedupeKey: `${RECOMPUTE_JOB}:${month}:${today}` });
  }
}

/** For the Amazon sync and rule changes: queue a recompute of one brand's statements for every month the days touch
    (by default the last 30 days, the days a sync rewrites), never a month that hasn't started and at most
    MAX_MONTHS_BACK months back. Days entirely in the future queue nothing. Pass the caller's transaction to queue
    only if it commits, and a run id so a retried sync doesn't queue the same work twice. Answers the months. */
export async function queueStatementRecompute(opts: {
  brandId: string;
  /** the first and last day that changed, YYYY-MM-DD */
  from?: string;
  to?: string;
  runId?: string;
  tx?: Tx;
  now?: Date;
  cause?: string;
}): Promise<string[]> {
  const brandId = opts.brandId.toLowerCase();
  if (!isUuid(brandId)) throw new TypeError('not a brand id');
  const { timezone } = await getMoneySettings();
  const today = todayIn(timezone, opts.now ?? new Date());
  // a change from a day still to come (rates set for next month) is a range of its own, not a backwards one
  const to = opts.to ?? (opts.from && opts.from > today ? opts.from : today);
  const from = opts.from ?? addDays(to, -30);
  if (!isRealDate(from) || !isRealDate(to) || from > to) throw new RangeError('not a day range');
  if (from > today) return [];
  const last = monthOf(to < today ? to : today);
  const earliest = shiftMonth(monthOf(today), -(MAX_MONTHS_BACK - 1));
  const months: string[] = [];
  for (let m = monthOf(from) < earliest ? earliest : monthOf(from); m <= last; m = shiftMonth(m, 1)) months.push(m);
  for (const month of months) {
    await enqueue(
      RECOMPUTE_JOB,
      { month, brandId, cause: opts.cause ?? 'sync' },
      { tx: opts.tx, dedupeKey: opts.runId ? `${RECOMPUTE_JOB}:${month}:${brandId}:${opts.runId}` : undefined },
    );
  }
  return months;
}
