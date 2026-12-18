/* AIC Creator Platform: the report emails as background jobs.
   - 'reports.weekly' and 'reports.monthly' (payload { brandId, period, today }) build one brand's report for the
     period and queue one email per recipient (email.send, sealed), with an audit row ('report.sent') that the report
     history reads. "today" is pinned when the job is queued, so a retry sends the same figures. Running twice does no
     harm: each email has a dedupe key per brand, period and recipient.
   - scheduleReports(now) queues them: the weekly report on Mondays from 08:00 UTC, the monthly on the 3rd from 08:00
     UTC, one job per brand that has recipients, deduped by period. A scheduler that was down all of that day catches
     up the next day (the period is worked out from the send day, so it is the same one); later than that, the
     report is skipped rather than sent late. */
import 'server-only';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { auditLog, brands, reportRecipients } from '@/db/schema';
import { hashToken } from '../crypto';
import { db } from '../db';
import { env } from '../env';
import { enqueue, type JobHandler } from '../jobs';
import { queueEmail } from '../notify';
import { getSetting } from '../settings';
import { WEBHOOK_JOBS } from '../webhooks';
import { brandRow, monthlyReportData, recipientsOf, reportClock, weeklyReportData } from './data';
import { monthlyReportEmail, weeklyReportEmail } from './email';
import { addDays, isRealDay, monthlyPeriod, parsePeriod, todayIn, weekday, weeklyPeriod } from './periods';

export const WEEKLY_JOB = 'reports.weekly';
export const MONTHLY_JOB = 'reports.monthly';
export const REPORT_HOUR_UTC = 8;
/** the day of the month the monthly report goes out */
export const MONTHLY_DAY = 3;

const payloadSchema = z.object({
  brandId: z.uuid(),
  period: z.string().max(10),
  today: z.string().refine(isRealDay, 'not a day'),
});

async function sendReport(kind: 'weekly' | 'monthly', payload: Record<string, unknown>): Promise<void> {
  const job = payloadSchema.parse(payload);
  const period = parsePeriod(job.period);
  if (!period || period.kind !== (kind === 'weekly' ? 'Weekly' : 'Monthly'))
    throw new Error('not a ' + kind + ' period');
  const brand = await brandRow(job.brandId);
  if (!brand || brand.archivedAt) return; // archived since it was queued: nothing to send
  const recipients = await recipientsOf(brand.id);
  if (!recipients.length) return;
  const clock = await reportClock({ today: job.today });
  const links = { appUrl: env().APP_URL };
  const entityId = kind + ':' + period.key;
  const render =
    kind === 'weekly'
      ? await weeklyReportData(brand.id, clock, period).then((d) => (to: string) => weeklyReportEmail(to, d, links))
      : await monthlyReportData(brand.id, clock, period).then((d) => (to: string) => monthlyReportEmail(to, d, links));
  await db().transaction(async (tx) => {
    for (const r of recipients) {
      const email = render(r.email);
      // the address is hashed so the queue's dedupe keys hold no personal data
      const who = (await hashToken(r.email.toLowerCase())).slice(0, 24);
      await queueEmail(tx, email, `report:${entityId}:${brand.id}:${who}`);
    }
    const [already] = await tx
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(and(eq(auditLog.action, 'report.sent'), eq(auditLog.brandId, brand.id), eq(auditLog.entityId, entityId)))
      .limit(1);
    if (!already)
      await tx.insert(auditLog).values({
        action: 'report.sent',
        entityType: 'report',
        entityId,
        brandId: brand.id,
        after: { kind, period: period.key, recipients: recipients.length },
      });
  });
}

/** "Send a test" on Reports: the brand's latest weekly or monthly report, built now, emailed to one person (the
    one asking), with "Test:" before the subject. No audit row and no history entry: only real sends are recorded. */
export async function sendTestReport(kind: 'weekly' | 'monthly', brandId: string, to: string): Promise<void> {
  const brand = await brandRow(brandId);
  if (!brand) throw new Error('no such brand');
  const clock = await reportClock();
  const links = { appUrl: env().APP_URL };
  const email =
    kind === 'weekly'
      ? weeklyReportEmail(to, await weeklyReportData(brand.id, clock), links)
      : monthlyReportEmail(to, await monthlyReportData(brand.id, clock), links);
  await db().transaction((tx) => queueEmail(tx, { ...email, subject: 'Test: ' + email.subject }));
}

/** slice 8's job kinds, registered in lib/server/job-handlers.ts: the report emails and the subscription hook's
    deliveries (lib/server/webhooks.ts) */
export const REPORT_JOBS: Record<string, JobHandler> = {
  [WEEKLY_JOB]: async (payload) => sendReport('weekly', payload),
  [MONTHLY_JOB]: async (payload) => sendReport('monthly', payload),
  ...WEBHOOK_JOBS,
};

/** brands that are live and have at least one report recipient */
/** the live brands with someone to send to, and which of their report emails are switched on */
async function brandsWithRecipients(): Promise<{ id: string; weekly: boolean; monthly: boolean }[]> {
  return db()
    .selectDistinct({ id: brands.id, weekly: brands.weeklyReport, monthly: brands.monthlyReport })
    .from(brands)
    .innerJoin(reportRecipients, eq(reportRecipients.brandId, brands.id))
    .where(isNull(brands.archivedAt));
}

/** Queue the report jobs due at `now` (called every few minutes by the scheduler; idempotent through dedupe keys).
    Answers how many jobs it offered to the queue. */
export async function scheduleReports(now: Date = new Date()): Promise<number> {
  const utcDay = now.toISOString().slice(0, 10);
  const due = now.getUTCHours() >= REPORT_HOUR_UTC;
  const dom = Number(utcDay.slice(8, 10));
  // the send day: today from 08:00 UTC, or yesterday all of the next day (catching up a missed one)
  const weeklyDay = weekday(utcDay) === 0 ? (due ? utcDay : null) : weekday(utcDay) === 1 ? addDays(utcDay, -1) : null;
  const monthlyDay = dom === MONTHLY_DAY ? (due ? utcDay : null) : dom === MONTHLY_DAY + 1 ? addDays(utcDay, -1) : null;
  if (!weeklyDay && !monthlyDay) return 0;

  const targets = await brandsWithRecipients();
  if (!targets.length) return 0;
  const { timezone } = await getSetting('money');
  const today = todayIn(timezone, now);
  let queued = 0;
  const queue = async (kind: string, period: string) => {
    // a brand that switched this report off on Reports gets none
    const on = targets.filter((t) => (kind === WEEKLY_JOB ? t.weekly : t.monthly));
    for (const { id: brandId } of on) {
      await enqueue(kind, { brandId, period, today }, { dedupeKey: kind + ':' + brandId + ':' + period });
      queued++;
    }
  };
  if (weeklyDay) await queue(WEEKLY_JOB, weeklyPeriod(weeklyDay).key);
  if (monthlyDay) await queue(MONTHLY_JOB, monthlyPeriod(monthlyDay).key);
  return queued;
}

/** the report jobs for a brand that haven't finished or that failed, for the report history */
export async function pendingReportJobs(brandId: string | null) {
  const rows = (await db().execute(sql`
    select kind, status::text as status, payload->>'brandId' as "brandId", payload->>'period' as period, created_at as "createdAt"
    from jobs where kind in (${WEEKLY_JOB}, ${MONTHLY_JOB}) and status in ('queued', 'running', 'failed')
    ${brandId ? sql`and payload->>'brandId' = ${brandId}` : sql``}
    order by created_at desc limit 200`)) as unknown as {
    kind: string;
    status: 'queued' | 'running' | 'failed';
    brandId: string;
    period: string;
    createdAt: string | Date;
  }[];
  return rows;
}
