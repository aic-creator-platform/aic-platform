'use server';
/* AIC Creator Platform: brand and creator onboarding, and the creator's own profile.
   The first step of each onboarding takes the invite token (hidden field `t`), creates the account and signs the
   person in; the later steps act on that session. Each step tells Discord (onboarding steps channel). */
import { CHOSEN_PLACEMENTS } from '@/lib/placements';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import {
  brands,
  campaignCreators,
  campaigns,
  creatorPlacements,
  creators,
  PLACEMENTS,
  trackingLinks,
  users,
} from '@/db/schema';
import { list, runAction, text } from '@/lib/server/action';
import { ensureLinks } from '@/lib/server/amazon/links';
import { audit } from '@/lib/server/audit';
import { db } from '@/lib/server/db';
import { PLACEMENT_NAME } from '@/lib/server/display';
import { env } from '@/lib/server/env';
import { limitByIp } from '@/lib/server/limits';
import { queueDiscord } from '@/lib/server/notify';
import { createBrandUserFromInvite, createCreatorFromInvite } from '@/lib/server/onboarding';
import { ActionError, requireActor } from '@/lib/server/viewer';
import type { Answer, Fields } from './types';

const LINK_SPENT = 'This link has been used. If you already made your account, sign in.';
const token = z
  .string({ error: LINK_SPENT })
  .min(20, 'This link has expired. Ask the AIC team for a new one.')
  .max(200);
const newPassword = z
  .string()
  .min(10, 'Use at least 10 characters for your password.')
  .max(128, 'Use at most 128 characters.');

/* ---- brand onboarding ---- */

export async function createBrandAccount(f: Fields): Promise<Answer> {
  const schema = z.object({ t: token, name: text(120, 'Enter your name.'), password: newPassword });
  return runAction('createBrandAccount', schema, f, async (v) => {
    await limitByIp('onboard', 20, 60 * 60);
    await createBrandUserFromInvite(v.t, v.name, v.password);
  });
}

/* ---- creator onboarding ---- */

export async function createCreatorAccount(f: Fields): Promise<Answer> {
  const schema = z.object({ t: token, full_name: text(120, 'Enter your name.'), password: newPassword });
  return runAction('createCreatorAccount', schema, f, async (v) => {
    await limitByIp('onboard', 20, 60 * 60);
    await createCreatorFromInvite(v.t, v.full_name, v.password);
  });
}

async function myCreator() {
  const v = await requireActor('creator');
  if (!v.creatorId) throw new ActionError('Your creator profile isn’t set up yet. Ask the AIC team.', 'not-found');
  return { v, creatorId: v.creatorId };
}

/** Onboarding "Your profile": the display name and the payout email (Instagram and Facebook connect separately). */
export async function saveCreatorAccounts(f: Fields): Promise<Answer> {
  const schema = z.object({
    display_name: z.string().trim().max(120, 'That’s too long.').optional(),
    payout_email: z
      .string()
      .trim()
      .toLowerCase()
      .optional()
      .transform((v) => v || undefined)
      .pipe(z.email('Enter the email your payouts go to.').optional()),
  });
  return runAction('saveCreatorAccounts', schema, f, async (input) => {
    const { v, creatorId } = await myCreator();
    await db().transaction(async (tx) => {
      const [before] = await tx.select().from(creators).where(eq(creators.id, creatorId)).limit(1);
      const patch = {
        ...(input.display_name ? { name: input.display_name } : {}),
        ...(input.payout_email
          ? { payoutEmail: input.payout_email, payoutMethod: before.payoutMethod ?? 'paypal' }
          : {}),
        updatedAt: new Date(),
      } as const;
      await tx.update(creators).set(patch).where(eq(creators.id, creatorId));
      if (input.display_name)
        await tx.update(users).set({ name: input.display_name, updatedAt: new Date() }).where(eq(users.id, v.userId));
      await audit(tx, v, {
        action: 'creator.profile.update',
        entityType: 'creator',
        entityId: creatorId,
        before: { name: before.name, payoutEmail: before.payoutEmail },
        after: { name: input.display_name ?? before.name, payoutEmail: input.payout_email ?? before.payoutEmail },
      });
      await queueDiscord(tx, {
        event: 'step',
        title: 'Onboarding: profile saved',
        lines: [`**${input.display_name || before.name}** added their profile and payout email.`],
        url: env().APP_URL + '/admin/creators/' + before.slug,
      });
    });
  });
}

/** Onboarding "Where will you share your links?": the creator's placements. Their campaign links follow. */
export async function saveCreatorPayout(f: Fields): Promise<Answer> {
  const schema = z.object({
    placements: list(z.enum(CHOSEN_PLACEMENTS)).pipe(z.array(z.enum(CHOSEN_PLACEMENTS)).min(1, 'Choose at least one.')),
  });
  return runAction('saveCreatorPayout', schema, f, async (input) => {
    const { v, creatorId } = await myCreator();
    const picked = [...new Set(input.placements)];
    await db().transaction(async (tx) => {
      const before = await tx
        .select({ p: creatorPlacements.placement })
        .from(creatorPlacements)
        .where(eq(creatorPlacements.creatorId, creatorId));
      await tx.delete(creatorPlacements).where(eq(creatorPlacements.creatorId, creatorId));
      await tx.insert(creatorPlacements).values(picked.map((p) => ({ creatorId, placement: p })));
      const [c] = await tx
        .select({ name: creators.name, slug: creators.slug })
        .from(creators)
        .where(eq(creators.id, creatorId));
      const live = await tx
        .select({ campaign: campaigns.name, brand: brands.name })
        .from(campaignCreators)
        .innerJoin(campaigns, eq(campaigns.id, campaignCreators.campaignId))
        .innerJoin(brands, eq(brands.id, campaigns.brandId))
        .where(and(eq(campaignCreators.creatorId, creatorId), inArray(campaignCreators.status, ['active'])));
      await audit(tx, v, {
        action: 'creator.placements.update',
        entityType: 'creator',
        entityId: creatorId,
        before: { placements: before.map((b) => b.p) },
        after: { placements: picked },
      });
      await queueDiscord(tx, {
        event: 'step',
        title: 'Onboarding: placements chosen',
        lines: [
          `**${c.name}** will share links through ${picked.map((p) => PLACEMENT_NAME[p]).join(', ')}.`,
          ...(live.length ? ['Campaigns: ' + live.map((l) => `${l.campaign} (${l.brand})`).join(', ')] : []),
        ],
        url: env().APP_URL + '/admin/creators/' + c.slug,
      });
    });
    // a link for each picked placement on each campaign they're active on. Inside a transaction ensureLinks never
    // waits on Amazon: in live mode it queues the work (a background job makes the links within moments), in mock
    // mode it makes them at once, and for a brand not yet connected it waits until the brand connects.
    const active = await db()
      .select({ campaignId: campaignCreators.campaignId })
      .from(campaignCreators)
      .where(and(eq(campaignCreators.creatorId, creatorId), eq(campaignCreators.status, 'active')));
    for (const a of active) await db().transaction((tx) => ensureLinks(tx, a.campaignId, creatorId));
  });
}

/* ---- creator profile page ---- */

export async function saveProfile(f: Fields): Promise<Answer> {
  const schema = z.object({
    name: text(120, 'Enter your name.').optional(),
    handle: z
      .string()
      .trim()
      .transform((h) => h.replace(/^@+/, ''))
      .pipe(
        z
          .string()
          .max(60)
          .regex(/^[A-Za-z0-9._-]*$/, 'Use your handle as it appears on your profile.'),
      )
      .optional(),
    // left empty: not given yet (it doesn't stop the rest from saving)
    payout_email: z
      .string()
      .trim()
      .toLowerCase()
      .optional()
      .transform((v) => v || undefined)
      .pipe(z.email('Enter the email your payouts go to.').optional()),
    payout_method: z.enum(['paypal', 'wise', 'bank'], 'Choose how you’re paid.').optional(),
    placements: list(z.enum(CHOSEN_PLACEMENTS)).optional(),
  });
  // everything is checked before anything is saved, so a mistake in one field never leaves half the form saved
  const checked = await runAction('saveProfile', schema, f, async () => {});
  if (!checked.ok) return checked;
  // placements changed on the profile go through the same save as onboarding (links for new placements follow)
  const placed = f.placements === undefined ? null : await saveCreatorPayout({ placements: f.placements });
  if (placed && !placed.ok) return placed;
  return runAction('saveProfile', schema, f, async (input) => {
    const { v, creatorId } = await myCreator();
    await db().transaction(async (tx) => {
      const [before] = await tx.select().from(creators).where(eq(creators.id, creatorId)).limit(1);
      const patch = {
        ...(input.name ? { name: input.name } : {}),
        ...(input.handle !== undefined ? { handle: input.handle || null } : {}),
        ...(input.payout_email ? { payoutEmail: input.payout_email } : {}),
        ...(input.payout_method ? { payoutMethod: input.payout_method } : {}),
        updatedAt: new Date(),
      };
      await tx.update(creators).set(patch).where(eq(creators.id, creatorId));
      if (input.name)
        await tx.update(users).set({ name: input.name, updatedAt: new Date() }).where(eq(users.id, v.userId));
      await audit(tx, v, {
        action: 'creator.profile.update',
        entityType: 'creator',
        entityId: creatorId,
        before: {
          name: before.name,
          handle: before.handle,
          payoutEmail: before.payoutEmail,
          payoutMethod: before.payoutMethod,
        },
        after: {
          name: patch.name ?? before.name,
          handle: patch.handle ?? before.handle,
          payoutEmail: patch.payoutEmail ?? before.payoutEmail,
          payoutMethod: patch.payoutMethod ?? before.payoutMethod,
        },
      });
    });
  });
}

/** the links of the creator's active campaigns, for the last onboarding step */
export async function myOnboardingLinks(_f: Fields): Promise<
  | {
      ok: true;
      links: { placement: (typeof PLACEMENTS)[number]; url: string; campaign: string }[];
      /** on at least one campaign: links still to come are being made, not waiting for a campaign */
      joined: boolean;
    }
  | { ok: false; error: string }
> {
  return runAction('myOnboardingLinks', z.object({}), {}, async () => {
    const { creatorId } = await myCreator();
    const [on] = await db()
      .select({ c: campaignCreators.campaignId })
      .from(campaignCreators)
      .where(and(eq(campaignCreators.creatorId, creatorId), eq(campaignCreators.status, 'active')))
      .limit(1);
    const rows = await db()
      .select({ placement: trackingLinks.placement, url: trackingLinks.url, campaign: campaigns.name })
      .from(trackingLinks)
      .innerJoin(campaigns, eq(campaigns.id, trackingLinks.campaignId))
      .innerJoin(
        campaignCreators,
        and(
          eq(campaignCreators.campaignId, trackingLinks.campaignId),
          eq(campaignCreators.creatorId, trackingLinks.creatorId),
        ),
      )
      .where(
        and(
          eq(trackingLinks.creatorId, creatorId),
          eq(campaignCreators.status, 'active'),
          isNull(trackingLinks.endedAt),
        ),
      );
    return { links: rows, joined: !!on };
  });
}
