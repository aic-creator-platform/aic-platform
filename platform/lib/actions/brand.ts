'use server';
/* AIC Creator Platform: the brand team's own forms: report recipients and inviting teammates. Every action acts on
   the brand the viewer is looking at (a brand user's own; an admin's "as admin" brand), never a brand the browser
   names. Each change and its audit row are written in one transaction; emails are queued in the same one. */
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { brands, reportRecipients, users } from '@/db/schema';
import { email, isoDate, optText, runAction, uuid } from '@/lib/server/action';
import { EXPORTS, exportRows, MAX_EXPORT_DAYS, type CsvRows } from '@/lib/server/exports';
import { audit } from '@/lib/server/audit';
import { db } from '@/lib/server/db';
import { inviteEmail } from '@/lib/server/email';
import { createInvite, INVITE_DAYS } from '@/lib/server/invites';
import { limit } from '@/lib/server/limits';
import { queueEmail } from '@/lib/server/notify';
import { ActionError, activeBrandId, assertBrand, clientIp, requireActor, type Viewer } from '@/lib/server/viewer';
import type { Fields } from './types';
import type { Answer } from '@/lib/server/action';

/** A CSV export for the dates chosen (Reports screens). A brand user exports their own brand, never statements; an
    admin picks a brand, or every brand ("all"). Read-only. */
export async function exportCsv(f: Fields): Promise<Answer<{ rows: CsvRows }>> {
  return runAction(
    'exportCsv',
    z.object({
      what: z.enum(EXPORTS, 'Choose what to export.'),
      from: isoDate,
      to: isoDate,
      brand_id: z.union([z.literal('all'), uuid]).optional(),
    }),
    f,
    async (input) => {
      const v = await requireActor('admin', 'brand');
      await limit('csv-export:' + v.userId, 120, 3600);
      if (input.from > input.to) throw new ActionError('Choose a start date on or before the end date.');
      const days = (Date.parse(input.to) - Date.parse(input.from)) / 86_400_000 + 1;
      if (days > MAX_EXPORT_DAYS) throw new ActionError('Choose a range of up to ' + MAX_EXPORT_DAYS + ' days.');
      let brandId: string | null;
      if (v.role === 'admin') {
        brandId = input.brand_id === 'all' ? null : (input.brand_id ?? null);
        if (brandId) {
          const [b] = await db().select({ id: brands.id }).from(brands).where(eq(brands.id, brandId)).limit(1);
          if (!b) throw new ActionError('That brand no longer exists.', 'not-found');
        }
      } else {
        if (input.what === 'statements') throw new ActionError("You don't have access to that.", 'forbidden');
        brandId = (await ownBrand(v)).id;
      }
      return { rows: await exportRows({ kind: input.what, brandId, from: input.from, to: input.to }) };
    },
  );
}

/** "Send a test": the brand's latest weekly or monthly report, emailed to the person asking. An admin names the
    brand (or uses the one they're viewing); a brand user gets their own brand's. */
export async function sendTestReport(f: Fields): Promise<Answer> {
  return runAction(
    'sendTestReport',
    z.object({ report: z.enum(['weekly', 'monthly']), brand_id: uuid.optional() }),
    f,
    async (input) => {
      const v = await requireActor('admin', 'brand');
      await limit('test-report:' + v.userId, 10, 3600);
      const b = input.brand_id && v.role === 'admin' ? await brandById(input.brand_id) : await ownBrand(v);
      const { sendTestReport: send } = await import('@/lib/server/reports/jobs');
      await send(input.report, b.id, v.email);
    },
  );
}

/** Take someone off the brand's team (the brand's owner, or an admin). With no other brand, their account is
    deactivated too. */
export async function removeTeammate(f: Fields): Promise<Answer> {
  return runAction('removeTeammate', z.object({ user: uuid, brand_id: uuid.optional() }), f, async (input) => {
    const v = await requireActor('admin', 'brand');
    const b = input.brand_id && v.role === 'admin' ? await brandById(input.brand_id) : await ownBrand(v);
    const { removeTeammate: remove } = await import('@/lib/server/access');
    await remove(v, b.id, input.user);
  });
}

/** a brand by id (admins acting on any brand) */
async function brandById(id: string): Promise<{ id: string; name: string }> {
  const [b] = await db().select({ id: brands.id, name: brands.name }).from(brands).where(eq(brands.id, id)).limit(1);
  if (!b) throw new ActionError('That brand no longer exists.', 'not-found');
  return b;
}

/** the brand the viewer is working on, checked */
async function ownBrand(v: Viewer): Promise<{ id: string; name: string }> {
  const id = await activeBrandId(v);
  if (!id) throw new ActionError('Choose a brand first.');
  assertBrand(v, id);
  const [b] = await db().select({ id: brands.id, name: brands.name }).from(brands).where(eq(brands.id, id)).limit(1);
  if (!b) throw new ActionError('That brand no longer exists.', 'not-found');
  return b;
}

/** Add someone to the brand's weekly and monthly report emails. */
export async function addReportRecipient(f: Fields): Promise<Answer> {
  return runAction(
    'addReportRecipient',
    z.object({ email: email('Enter an email we can reply to.') }),
    f,
    async (input) => {
      const v = await requireActor('admin', 'brand');
      await limit('report-recipient:' + v.userId, 30, 3600);
      const b = await ownBrand(v);
      const ip = await clientIp();
      await db().transaction(async (tx) => {
        const added = await tx
          .insert(reportRecipients)
          .values({ brandId: b.id, email: input.email })
          .onConflictDoNothing()
          .returning({ email: reportRecipients.email });
        if (!added.length) throw new ActionError('That email already gets the reports.', 'conflict');
        await audit(
          tx,
          v,
          {
            action: 'report_recipient.add',
            entityType: 'report_recipient',
            brandId: b.id,
            after: { email: input.email },
          },
          ip,
        );
      });
    },
  );
}

/** Switch the brand's weekly or monthly report email on or off (Reports). */
export async function setReportSchedule(f: Fields): Promise<Answer> {
  return runAction(
    'setReportSchedule',
    z.object({
      report: z.enum(['weekly', 'monthly']),
      on: z.enum(['true', 'false']).transform((v) => v === 'true'),
      /** admins only: the brand to change (the Reports table); otherwise the brand being viewed */
      brand_id: uuid.optional(),
    }),
    f,
    async (input) => {
      const v = await requireActor('admin', 'brand');
      const b = input.brand_id && v.role === 'admin' ? await brandById(input.brand_id) : await ownBrand(v);
      const ip = await clientIp();
      await db().transaction(async (tx) => {
        await tx
          .update(brands)
          .set(input.report === 'weekly' ? { weeklyReport: input.on } : { monthlyReport: input.on })
          .where(eq(brands.id, b.id));
        await audit(
          tx,
          v,
          {
            action: 'report_schedule.set',
            entityType: 'brand',
            entityId: b.id,
            brandId: b.id,
            after: { report: input.report, on: input.on },
          },
          ip,
        );
      });
    },
  );
}

/** Take someone off the brand's report emails. */
export async function removeReportRecipient(f: Fields): Promise<Answer> {
  return runAction('removeReportRecipient', z.object({ email: email() }), f, async (input) => {
    const v = await requireActor('admin', 'brand');
    const b = await ownBrand(v);
    const ip = await clientIp();
    await db().transaction(async (tx) => {
      const gone = await tx
        .delete(reportRecipients)
        .where(and(eq(reportRecipients.brandId, b.id), eq(reportRecipients.email, input.email)))
        .returning({ email: reportRecipients.email });
      if (!gone.length) return;
      await audit(
        tx,
        v,
        {
          action: 'report_recipient.remove',
          entityType: 'report_recipient',
          brandId: b.id,
          before: { email: input.email },
        },
        ip,
      );
    });
  });
}

/** A brand user invites a colleague to their own brand: a brand-user invite, emailed, audited. */
export async function inviteTeammate(
  f: Fields,
): Promise<{ ok: true; url: string; name: string } | { ok: false; error: string }> {
  const schema = z.object({ name: optText(120), email: email('Enter their work email.') });
  return runAction('inviteTeammate', schema, f, async (input) => {
    const v = await requireActor('admin', 'brand');
    await limit('invite-teammate:' + v.userId, 10, 3600);
    const b = await ownBrand(v);
    const ip = await clientIp();
    return db().transaction(async (tx) => {
      const taken = await tx.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1);
      if (taken.length)
        throw new ActionError('That email already has an AIC account. Ask the AIC team to add them.', 'conflict');
      const inv = await createInvite(tx, {
        kind: 'brand-user',
        email: input.email,
        name: input.name ?? null,
        brandId: b.id,
        createdBy: v.userId,
      });
      await audit(
        tx,
        v,
        {
          action: 'user.invite',
          entityType: 'invite',
          entityId: inv.id,
          brandId: b.id,
          after: { email: input.email, role: 'brand', brand: b.name },
        },
        ip,
      );
      await queueEmail(tx, inviteEmail(input.email, { who: v.name, what: b.name, url: inv.url, days: INVITE_DAYS }));
      return { url: inv.url, name: input.name || input.email };
    });
  });
}
