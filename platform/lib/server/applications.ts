/* AIC Creator Platform: reviewing creator applications. Approving one makes the creator record (status invited, with
   the placements they applied with) and emails them a link to create their account; declining one tells them
   politely. Both are admin-only, run in one transaction with their audit row, and refuse a decided application. */
import 'server-only';
import { eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { applications, creatorPlacements, creators, users } from '@/db/schema';
import { audit } from './audit';
import { db } from './db';
import { noticeEmail } from './email';
import { createInvite, INVITE_DAYS } from './invites';
import { queueEmail } from './notify';
import { env } from './env';
import { ActionError, type Viewer } from './viewer';

export function slugify(v: string): string {
  return (
    v
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'creator'
  );
}

/** a creator slug nobody has yet: "jane-doe", then "jane-doe-2"... */
export async function freeCreatorSlug(tx: Tx, name: string): Promise<string> {
  const base = slugify(name);
  const taken = (await tx.execute(
    sql`select slug from creators where slug = ${base} or slug like ${base + '-%'}`,
  )) as unknown as { slug: string }[];
  const used = new Set(taken.map((r) => r.slug));
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(base + '-' + i)) return base + '-' + i;
}

async function openApplication(tx: Tx, id: string) {
  const [app] = await tx.select().from(applications).where(eq(applications.id, id)).for('update').limit(1);
  if (!app) throw new ActionError('That application no longer exists.', 'not-found');
  if (app.status === 'approved' || app.status === 'declined')
    throw new ActionError('That application was already ' + app.status + '.', 'conflict');
  return app;
}

export async function approveApplication(actor: Viewer, id: string): Promise<{ name: string; url?: string }> {
  return db().transaction(async (tx) => {
    let url: string | undefined;
    const app = await openApplication(tx, id);
    // an email can have one account: an invite to one a brand or admin signs in with could never be used
    const [user] = await tx.select({ role: users.role }).from(users).where(eq(users.email, app.email)).limit(1);
    if (user && user.role !== 'creator')
      throw new ActionError(
        app.email +
          ' already signs in to AIC as ' +
          (user.role === 'admin' ? 'an admin' : 'a brand user') +
          '. Ask them to apply with another email.',
        'conflict',
      );
    let [creator] = await tx.select().from(creators).where(eq(creators.email, app.email)).limit(1);
    if (creator?.status === 'inactive')
      throw new ActionError(creator.name + ' is an inactive creator. Reactivate them in Creators instead.', 'conflict');
    if (!creator) {
      [creator] = await tx
        .insert(creators)
        .values({
          slug: await freeCreatorSlug(tx, app.fullName),
          name: app.fullName,
          email: app.email,
          handle: app.handle,
          status: 'invited',
        })
        .returning();
      if (app.placements.length)
        await tx
          .insert(creatorPlacements)
          .values(app.placements.map((p) => ({ creatorId: creator.id, placement: p })))
          .onConflictDoNothing();
    }
    await tx
      .update(applications)
      .set({ status: 'approved', reviewedBy: actor.userId, reviewedAt: new Date(), creatorId: creator.id })
      .where(eq(applications.id, id));
    await audit(tx, actor, {
      action: 'application.approve',
      entityType: 'application',
      entityId: id,
      before: { status: app.status },
      after: { status: 'approved', creatorId: creator.id },
    });
    // an applicant who already has an account just gets told; everyone else gets the link to make one
    if (creator.userId) {
      await queueEmail(
        tx,
        noticeEmail(
          app.email,
          'You’re approved on AIC',
          [
            `Good news, ${app.fullName}: your application is approved.`,
            'Sign in to accept campaign invites and get your links.',
          ],
          { label: 'Sign in', href: env().APP_URL + '/sign-in' },
        ),
      );
    } else {
      const inv = await createInvite(tx, {
        kind: 'creator',
        email: app.email,
        name: app.fullName,
        creatorId: creator.id,
        createdBy: actor.userId,
      });
      await queueEmail(
        tx,
        noticeEmail(
          app.email,
          'You’re approved: set up your AIC account',
          [
            `Good news, ${app.fullName}: your application is approved.`,
            'Create your account, choose where you share links, and you can start accepting campaign invites.',
            `The link works for ${INVITE_DAYS} days.`,
          ],
          { label: 'Set up your account', href: inv.url },
        ),
      );
      url = inv.url;
    }
    // the admin can also send the same link themselves (the email only reaches addresses the mail service accepts)
    return { name: app.fullName, url };
  });
}

export async function declineApplication(actor: Viewer, id: string): Promise<{ name: string }> {
  return db().transaction(async (tx) => {
    const app = await openApplication(tx, id);
    await tx
      .update(applications)
      .set({ status: 'declined', reviewedBy: actor.userId, reviewedAt: new Date() })
      .where(eq(applications.id, id));
    await audit(tx, actor, {
      action: 'application.decline',
      entityType: 'application',
      entityId: id,
      before: { status: app.status },
      after: { status: 'declined' },
    });
    await queueEmail(
      tx,
      noticeEmail(app.email, 'Your AIC application', [
        `Thanks for applying, ${app.fullName}.`,
        'The AIC team can’t offer you a place right now. You’re welcome to apply again later.',
      ]),
    );
    return { name: app.fullName };
  });
}

/** A fresh setup link for an approved applicant who hasn't made their account yet, for the admin to send. The link
    sent before stops working (one open invite per person). Admins only (the action checks). */
export async function applicationSetupLink(actor: Viewer, id: string): Promise<{ name: string; url: string }> {
  return db().transaction(async (tx) => {
    const [app] = await tx.select().from(applications).where(eq(applications.id, id)).limit(1);
    if (!app || app.status !== 'approved') throw new ActionError('Approve the application first.', 'conflict');
    const [creator] = await tx.select().from(creators).where(eq(creators.email, app.email)).limit(1);
    if (!creator) throw new ActionError('That creator no longer exists.', 'not-found');
    if (creator.userId) throw new ActionError('They already have an account. They can sign in.', 'conflict');
    const inv = await createInvite(tx, {
      kind: 'creator',
      email: app.email,
      name: app.fullName,
      creatorId: creator.id,
      createdBy: actor.userId,
    });
    // the link itself is never recorded
    await audit(tx, actor, { action: 'application.invite_link', entityType: 'application', entityId: id });
    return { name: app.fullName, url: inv.url };
  });
}

/** opening an application for review marks a new one "Under review" */
export async function startReview(actor: Viewer, id: string): Promise<void> {
  await db().transaction(async (tx) => {
    const done = await tx
      .update(applications)
      .set({ status: 'under-review', reviewedBy: actor.userId })
      .where(sql`${applications.id} = ${id} and ${applications.status} = 'new'`)
      .returning({ id: applications.id });
    if (done.length)
      await audit(tx, actor, {
        action: 'application.review',
        entityType: 'application',
        entityId: id,
        before: { status: 'new' },
        after: { status: 'under-review' },
      });
  });
}
