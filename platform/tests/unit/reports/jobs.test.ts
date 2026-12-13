/* The report emails as jobs (lib/server/reports/jobs.ts): when they are queued, one per brand with recipients and
   period, and what a job queues (one sealed email per recipient, escaped, with absolute links) and records. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, like, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { db } from '@/lib/server/db';
import type { Email } from '@/lib/server/email';
import { openPayload } from '@/lib/server/payload';
import { MONTHLY_JOB, REPORT_JOBS, WEEKLY_JOB, scheduleReports } from '@/lib/server/reports/jobs';
import { hasDb } from '../support/db';
import { addRecipient, closeDb, makeWorld, sale, type World } from './fixtures';

const jobsFor = (kind: string, brandId: string) =>
  db()
    .select({ id: s.jobs.id, dedupeKey: s.jobs.dedupeKey, payload: s.jobs.payload, runAt: s.jobs.runAt })
    .from(s.jobs)
    .where(and(eq(s.jobs.kind, kind), like(s.jobs.dedupeKey, `${kind}:${brandId}:%`)));

describe.skipIf(!hasDb)('report jobs', () => {
  let a: World;
  let quiet: World;
  afterAll(closeDb);

  beforeAll(async () => {
    a = await makeWorld({ brandName: 'Haverly <Skin> & "Co"', names: ['Imani <b>Brooks</b>'] });
    quiet = await makeWorld();
    await addRecipient(a.brandId, 'ana@haverly.example');
    await addRecipient(a.brandId, 'nathan@haverly.example');
    await sale(a.creators[0].links.manychat, '2026-11-17', 1234_56);
  });

  it('queues the weekly report on Monday from 08:00 UTC, once per brand and week, only for brands with recipients', async () => {
    expect(await scheduleReports(new Date('2026-12-07T07:59:00Z'))).toBe(0);
    expect(await jobsFor(WEEKLY_JOB, a.brandId)).toHaveLength(0);
    await scheduleReports(new Date('2026-12-07T08:00:00Z'));
    await scheduleReports(new Date('2026-12-07T09:30:00Z'));
    // the Tuesday catch-up asks for the same week, so nothing new
    await scheduleReports(new Date('2026-12-08T03:00:00Z'));
    const jobs = await jobsFor(WEEKLY_JOB, a.brandId);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].payload).toEqual({ brandId: a.brandId, period: '2026-W47', today: '2026-12-07' });
    expect(await jobsFor(WEEKLY_JOB, quiet.brandId)).toHaveLength(0);
    // Wednesday is too late for a missed Monday
    expect(await scheduleReports(new Date('2026-12-16T09:00:00Z'))).toBe(0);
  });

  it('a scheduler down all Monday catches up on Tuesday with that Monday week', async () => {
    const b = await makeWorld();
    await addRecipient(b.brandId, 'x@b.example');
    await scheduleReports(new Date('2026-12-15T10:00:00Z'));
    const jobs = await jobsFor(WEEKLY_JOB, b.brandId);
    expect(jobs.map((j) => (j.payload as { period: string }).period)).toEqual(['2026-W48']);
  });

  it('queues the monthly report on the 3rd from 08:00 UTC for the last full month', async () => {
    expect(await scheduleReports(new Date('2026-12-02T12:00:00Z'))).toBe(0);
    await scheduleReports(new Date('2026-12-03T07:00:00Z'));
    expect(await jobsFor(MONTHLY_JOB, a.brandId)).toHaveLength(0);
    await scheduleReports(new Date('2026-12-03T08:01:00Z'));
    await scheduleReports(new Date('2026-12-04T08:01:00Z'));
    const jobs = await jobsFor(MONTHLY_JOB, a.brandId);
    expect(jobs).toHaveLength(1);
    expect((jobs[0].payload as { period: string }).period).toBe('2026-11');
    expect(jobs[0].dedupeKey).toBe(`${MONTHLY_JOB}:${a.brandId}:2026-11`);
  });

  it('a weekly job queues one sealed email per recipient, escaped and with absolute links, and records the send once', async () => {
    const payload = { brandId: a.brandId, period: '2026-W47', today: '2026-12-07' };
    await REPORT_JOBS[WEEKLY_JOB](payload, { jobId: 1 });
    await REPORT_JOBS[WEEKLY_JOB](payload, { jobId: 2 }); // a rerun sends nothing twice
    const emails = await db()
      .select({ payload: s.jobs.payload, dedupeKey: s.jobs.dedupeKey })
      .from(s.jobs)
      .where(and(eq(s.jobs.kind, 'email.send'), like(s.jobs.dedupeKey, `report:weekly:2026-W47:${a.brandId}:%`)));
    expect(emails).toHaveLength(2);
    for (const e of emails) {
      expect(Object.keys(e.payload as object)).toEqual(['sealed']);
      expect(e.dedupeKey).not.toContain('@');
    }
    const opened = await Promise.all(emails.map((e) => openPayload<Email>(e.payload as Record<string, unknown>)));
    expect(opened.map((m) => m.to).sort()).toEqual(['ana@haverly.example', 'nathan@haverly.example']);
    const m = opened[0];
    expect(m.subject).toBe('Haverly <Skin> & "Co", Nov 16 to Nov 22: $1,234.56 in final sales from creators');
    expect(m.html).toContain('Haverly &lt;Skin&gt; &amp; &quot;Co&quot;');
    expect(m.html).toContain('Imani &lt;b&gt;Brooks&lt;/b&gt;, $1,234.56');
    expect(m.html).toContain('href="http://127.0.0.1:3999/brand"');
    expect(m.text).toContain('Final sales from creators: $1,234.56');

    const sent = await db()
      .select({ after: s.auditLog.after })
      .from(s.auditLog)
      .where(and(eq(s.auditLog.action, 'report.sent'), eq(s.auditLog.brandId, a.brandId)));
    expect(sent).toEqual([{ after: { kind: 'weekly', period: '2026-W47', recipients: 2 } }]);
  });

  it('a job for a brand archived since, or with no recipients, sends nothing; a bad payload fails', async () => {
    await REPORT_JOBS[MONTHLY_JOB]({ brandId: quiet.brandId, period: '2026-11', today: '2026-12-03' }, { jobId: 3 });
    const archived = await makeWorld();
    await addRecipient(archived.brandId, 'gone@b.example');
    await db().update(s.brands).set({ archivedAt: new Date() }).where(eq(s.brands.id, archived.brandId));
    await REPORT_JOBS[MONTHLY_JOB]({ brandId: archived.brandId, period: '2026-11', today: '2026-12-03' }, { jobId: 4 });
    const [{ n }] = (await db().execute(
      sql`select count(*)::int as n from jobs where kind = 'email.send' and (dedupe_key like ${'%' + quiet.brandId + '%'} or dedupe_key like ${'%' + archived.brandId + '%'})`,
    )) as unknown as { n: number }[];
    expect(n).toBe(0);
    await expect(
      REPORT_JOBS[WEEKLY_JOB]({ brandId: a.brandId, period: '2026-11', today: '2026-12-03' }, { jobId: 5 }),
    ).rejects.toThrow('not a weekly period');
    await expect(
      REPORT_JOBS[WEEKLY_JOB]({ brandId: 'x', period: '2026-W47', today: '2026-12-07' }, { jobId: 6 }),
    ).rejects.toThrow();
  });

  // last: its January run would also queue reports for the brands the tests above count
  it('skips a report the brand switched off on Reports, and keeps the other one', async () => {
    const off = await makeWorld();
    await addRecipient(off.brandId, 'y@off.example');
    await db().update(s.brands).set({ weeklyReport: false }).where(eq(s.brands.id, off.brandId));
    await scheduleReports(new Date('2026-12-21T09:00:00Z')); // a Monday
    await scheduleReports(new Date('2027-01-03T09:00:00Z')); // the 3rd
    expect(await jobsFor(WEEKLY_JOB, off.brandId)).toHaveLength(0);
    expect(await jobsFor(MONTHLY_JOB, off.brandId)).toHaveLength(1);
  });
});
