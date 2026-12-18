'use server';
/* AIC Creator Platform: the public forms: request access, apply as a creator, accept a campaign invite.
   Anyone can send these, so each one is rate-limited per visitor and per email, and each answers the same way
   whether or not the email is already known (no account discovery through the forms). */
import { CHOSEN_PLACEMENTS } from '@/lib/placements';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { accessRequests, applications, PLACEMENTS, users } from '@/db/schema';
import { email, list, runAction, text } from '@/lib/server/action';
import { audit } from '@/lib/server/audit';
import { db } from '@/lib/server/db';
import { noticeEmail } from '@/lib/server/email';
import { env } from '@/lib/server/env';
import { limit, limitByIp } from '@/lib/server/limits';
import { notifyUser, queueDiscord, queueEmail } from '@/lib/server/notify';
import type { Tx } from '@/db/client';
import { ensureLinks } from '@/lib/server/amazon/links';
import { acceptCampaignInvite } from '@/lib/server/campaign-invites';
import { joinWithLink } from '@/lib/server/invite-links';
import { requireActor } from '@/lib/server/viewer';
import type { Answer, Fields } from './types';

const PLACEMENT_LABEL: Record<(typeof PLACEMENTS)[number], string> = {
  manychat: 'ManyChat',
  'link-in-bio': 'Link-in-bio',
  'facebook-bio-button': 'Facebook bio button',
  'manychat-growth': 'ManyChat growth',
};

/** every active admin gets the bell notification */
async function notifyAdmins(tx: Tx, note: { title: string; body: string; href: string }) {
  const admins = await tx.select({ id: users.id }).from(users).where(eq(users.role, 'admin'));
  for (const a of admins) await notifyUser(tx, a.id, note);
}

/* ---- Request access (brands and agencies) ---- */

const requestSchema = z.object({
  name: text(120, 'Enter your name.'),
  work_email: email('Enter an email we can reply to.'),
  company_name: z
    .string()
    .trim()
    .max(160, 'That’s too long.')
    .optional()
    .transform((v) => v || null),
  you_are: z.enum(['brand', 'agency'], { error: 'Choose one.' }),
  brand_registry: z.enum(['enrolled', 'vendor', 'not-yet', 'not-sure'], { error: 'Choose one.' }),
});

export async function requestAccess(f: Fields): Promise<Answer> {
  return runAction('requestAccess', requestSchema, f, async (v) => {
    await limitByIp('request-access', 5, 60 * 60);
    await limit('request-access:email:' + v.work_email, 3, 24 * 60 * 60);
    await db().transaction(async (tx) => {
      const [row] = await tx
        .insert(accessRequests)
        .values({
          name: v.name,
          workEmail: v.work_email,
          companyName: v.company_name,
          kind: v.you_are,
          brandRegistry: v.brand_registry,
        })
        .returning({ id: accessRequests.id });
      await audit(tx, null, { action: 'access_request.create', entityType: 'access_request', entityId: row.id });
      await notifyAdmins(tx, {
        title: 'New access request',
        body: `${v.name}${v.company_name ? ', ' + v.company_name : ''} (${v.you_are}) asked for access. Reply to ${v.work_email}, then add them under Brands.`,
        href: '/admin/requests',
      });
      await queueEmail(
        tx,
        noticeEmail(v.work_email, 'We got your request', [
          `Thanks, ${v.name}. The AIC team will reply by email.`,
          'If your brand qualifies, they’ll set up your account and send you an invite to set your password.',
        ]),
      );
    });
  });
}

/* ---- Apply as a creator ---- */

const applySchema = z.object({
  full_name: text(120, 'Enter your name.'),
  email: email('Enter an email we can reply to.'),
  platform: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.enum(['instagram', 'facebook'], { error: 'Choose Instagram or Facebook.' })),
  handle: z
    .string()
    .trim()
    .transform((h) => h.replace(/^@+/, ''))
    .pipe(
      z
        .string()
        .min(1, 'Enter the handle you post from.')
        .max(60, 'That handle is too long.')
        .regex(
          /^[A-Za-z0-9._-]+$/,
          'Use the handle as it appears on your profile, letters, numbers, dots and underscores.',
        ),
    ),
  placements: list(z.enum(CHOSEN_PLACEMENTS)).pipe(z.array(z.enum(CHOSEN_PLACEMENTS)).min(1, 'Choose at least one.')),
});

export async function applyAsCreator(f: Fields): Promise<Answer> {
  return runAction('applyAsCreator', applySchema, f, async (v) => {
    await limitByIp('apply', 5, 60 * 60);
    await limit('apply:email:' + v.email, 3, 24 * 60 * 60);
    await db().transaction(async (tx) => {
      // one open application per email: a second one adds nothing (and says nothing different)
      const open = await tx
        .select({ id: applications.id })
        .from(applications)
        .where(and(eq(applications.email, v.email), inArray(applications.status, ['new', 'under-review'])))
        .limit(1);
      if (open.length) return;
      const placements = [...new Set(v.placements)];
      const [row] = await tx
        .insert(applications)
        .values({ fullName: v.full_name, email: v.email, platform: v.platform, handle: v.handle, placements })
        .returning({ id: applications.id });
      await audit(tx, null, { action: 'application.create', entityType: 'application', entityId: row.id });
      await notifyAdmins(tx, {
        title: 'New creator application',
        body: `${v.full_name} (@${v.handle}) applied.`,
        href: '/admin/applications',
      });
      await queueDiscord(
        tx,
        {
          event: 'application',
          title: 'New creator application',
          lines: [
            `**${v.full_name}** (@${v.handle} on ${v.platform === 'instagram' ? 'Instagram' : 'Facebook'})`,
            'Shares links through: ' + placements.map((p) => PLACEMENT_LABEL[p]).join(', '),
          ],
          url: env().APP_URL + '/admin/applications',
        },
        'discord:application:' + row.id,
      );
      await queueEmail(
        tx,
        noticeEmail(v.email, 'We got your application', [
          `Thanks, ${v.full_name}. The AIC team reviews each application.`,
          'Once you’re approved, you’ll get an email to set your password, then you can accept campaign invites and get your links.',
        ]),
      );
    });
  });
}

/* ---- Accept a campaign invite (/invite?t=), signed in as the invited creator ---- */
export async function acceptInvite(f: Fields): Promise<Answer> {
  const schema = z.object({ t: z.string().min(20, 'This invite is no longer open.').max(200) });
  return runAction('acceptInvite', schema, f, async ({ t }) => {
    const { campaignId, creatorId } = await acceptCampaignInvite(await requireActor('creator'), t);
    // queued in live mode (never waits on Amazon here), made at once in mock mode
    await db().transaction((tx) => ensureLinks(tx, campaignId, creatorId));
  });
}

/* ---- Accept or decline an open invite from inside the app (the creator's campaign page) ---- */
export async function answerInvite(f: Fields): Promise<Answer> {
  const schema = z.object({
    campaign: z.uuid('This invite is no longer open.'),
    answer: z.enum(['accept', 'decline']),
  });
  return runAction('answerInvite', schema, f, async ({ campaign, answer }) => {
    const { answerCampaignInvite } = await import('@/lib/server/campaign-invites');
    const { campaignId, creatorId } = await answerCampaignInvite(await requireActor('creator'), campaign, answer);
    if (answer === 'accept') await db().transaction((tx) => ensureLinks(tx, campaignId, creatorId));
  });
}

/* ---- Join a campaign through a reusable invite link (/invite?l=), signed in as a creator ---- */
export async function joinCampaignByLink(f: Fields): Promise<Answer> {
  const schema = z.object({ l: z.string().min(16, 'This invite link is no longer open.').max(100) });
  return runAction('joinCampaignByLink', schema, f, async ({ l }) => {
    const viewer = await requireActor('creator');
    await limit('join-link:' + viewer.userId, 20, 60 * 60);
    await joinWithLink(viewer, l);
  });
}
