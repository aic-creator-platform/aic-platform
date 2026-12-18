/* AIC Creator Platform: inviting creators to a campaign, and a creator accepting.
   - An invite puts the creator on the campaign as "invited", records the rates offered (as the creator's own
     commission rule for the brand, from today, when they differ from what the campaign pays), and emails a link
     to /invite?t=<token>. A creator without an account creates one from the same link.
   - Accepting (signed in as that creator) makes them active on the campaign; their tracking links follow. */
import 'server-only';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { brands, campaignCreators, campaigns, commissionRules, creators, invites } from '@/db/schema';
import { audit } from './audit';
import { db } from './db';
import { inviteEmail } from './email';
import { env } from './env';
import { createInvite, findInvite, INVITE_DAYS, spendInvite } from './invites';
import { notifyUser, queueDiscord, queueEmail } from './notify';
import { ActionError, type Viewer } from './viewer';

export interface InviteTerms {
  /** basis points per placement */
  rates: { manychat: number; linkInBio: number; fbBio: number; growth: number };
  retainerCents: number;
  message: string | null;
}

/** the offer, saved as the creator's rates for this one campaign from today (invite rates are per
    campaign), so a later invite to another campaign never changes what this one pays */
async function recordOffer(
  tx: Tx,
  actor: Viewer,
  brandId: string,
  creatorId: string,
  campaignId: string,
  t: InviteTerms,
) {
  const today = new Date().toISOString().slice(0, 10);
  const terms = {
    rateManychatBps: t.rates.manychat,
    rateLinkInBioBps: t.rates.linkInBio,
    rateFbBioBps: t.rates.fbBio,
    rateManychatGrowthBps: t.rates.growth,
    retainerCents: t.retainerCents,
  };
  await tx
    .insert(commissionRules)
    .values({
      brandId,
      campaignId,
      creatorId,
      effectiveFrom: today,
      ...terms,
      note: 'Offered with a campaign invite',
      createdBy: actor.userId,
    })
    .onConflictDoUpdate({
      target: [
        commissionRules.brandId,
        commissionRules.campaignId,
        commissionRules.creatorId,
        commissionRules.effectiveFrom,
      ],
      set: { ...terms, createdBy: actor.userId },
    });
}

/** why a campaign takes nobody new, or null while it does: archived (it, or its brand), or past its last day */
export function closedCampaign(c: {
  status: string;
  endsOn: string | null;
  brandArchivedAt: Date | string | null;
}): string | null {
  if (c.status === 'archived' || c.brandArchivedAt) return 'This campaign has closed, so the invite no longer works.';
  if (c.endsOn && c.endsOn < new Date().toISOString().slice(0, 10))
    return 'This campaign has ended, so the invite no longer works.';
  return null;
}

async function assertOpen(tx: Tx, campaignId: string) {
  const [c] = await tx
    .select({ status: campaigns.status, endsOn: campaigns.endsOn, brandArchivedAt: brands.archivedAt })
    .from(campaigns)
    .innerJoin(brands, eq(brands.id, campaigns.brandId))
    .where(eq(campaigns.id, campaignId))
    .limit(1);
  const closed = c ? closedCampaign(c) : 'This campaign no longer exists.';
  if (closed) throw new ActionError(closed, 'conflict');
}

export async function inviteCreatorsToCampaign(
  actor: Viewer,
  campaignId: string,
  creatorIds: string[],
  terms: InviteTerms,
): Promise<{ sent: number; skipped: number }> {
  const ids = [...new Set(creatorIds)];
  if (!ids.length) throw new ActionError('Pick at least one creator.');
  if (ids.length > 500) throw new ActionError('Invite up to 500 creators at a time.');
  return db().transaction(async (tx) => {
    const [camp] = await tx
      .select({
        id: campaigns.id,
        name: campaigns.name,
        brandId: campaigns.brandId,
        status: campaigns.status,
        endsOn: campaigns.endsOn,
        brandArchivedAt: brands.archivedAt,
        brand: brands.name,
      })
      .from(campaigns)
      .innerJoin(brands, eq(brands.id, campaigns.brandId))
      .where(eq(campaigns.id, campaignId))
      .limit(1);
    if (!camp || closedCampaign(camp)) throw new ActionError('That campaign isn’t open for invites.', 'not-found');
    const people = await tx
      .select({
        id: creators.id,
        name: creators.name,
        email: creators.email,
        slug: creators.slug,
        userId: creators.userId,
        status: creators.status,
      })
      .from(creators)
      .where(inArray(creators.id, ids));
    const onIt = await tx
      .select({ creatorId: campaignCreators.creatorId, status: campaignCreators.status })
      .from(campaignCreators)
      .where(and(eq(campaignCreators.campaignId, campaignId), inArray(campaignCreators.creatorId, ids)));
    const already = new Map(onIt.map((r) => [r.creatorId, r.status]));
    let sent = 0;
    for (const c of people) {
      if (c.status === 'inactive' || already.get(c.id) === 'active') continue;
      if (already.has(c.id)) {
        await tx
          .update(campaignCreators)
          .set({ status: 'invited', invitedAt: new Date() })
          .where(and(eq(campaignCreators.campaignId, campaignId), eq(campaignCreators.creatorId, c.id)));
      } else {
        await tx.insert(campaignCreators).values({
          campaignId,
          creatorId: c.id,
          status: 'invited',
          aaAdgroupId: c.slug.slice(0, 60),
          invitedAt: new Date(),
        });
      }
      await recordOffer(tx, actor, camp.brandId, c.id, campaignId, terms);
      const inv = await createInvite(tx, {
        kind: 'creator',
        email: c.email,
        name: c.name,
        creatorId: c.id,
        campaignId,
        createdBy: actor.userId,
      });
      if (terms.message) await tx.update(invites).set({ message: terms.message }).where(eq(invites.id, inv.id));
      await queueEmail(
        tx,
        inviteEmail(c.email, {
          who: camp.brand,
          what: 'their ' + camp.name + ' campaign',
          url: inv.url,
          days: INVITE_DAYS,
        }),
      );
      if (c.userId)
        await notifyUser(tx, c.userId, {
          title: camp.brand + ' invited you',
          body: 'Join ' + camp.name + ' to get your links. The invite is in your email.',
          href: '/creator/campaigns',
        });
      sent++;
    }
    await audit(tx, actor, {
      action: 'campaign.invite_creators',
      entityType: 'campaign',
      entityId: campaignId,
      brandId: camp.brandId,
      after: { invited: sent, rates: terms.rates, retainerCents: terms.retainerCents },
    });
    return { sent, skipped: people.length - sent + (ids.length - people.length) };
  });
}

/** A signed-in creator accepts their campaign invite (the token from /invite?t=). */
export async function acceptCampaignInvite(
  viewer: Viewer,
  token: string,
): Promise<{ campaignId: string; creatorId: string }> {
  const inv = await findInvite(token, 'creator');
  if (!inv?.campaignId || !inv.creatorId) throw new ActionError('This invite is no longer open.', 'not-found');
  if (viewer.role !== 'creator' || viewer.creatorId !== inv.creatorId)
    throw new ActionError('This invite is for another account. Sign in as the creator it was sent to.', 'forbidden');
  const campaignId = inv.campaignId;
  const creatorId = inv.creatorId;
  await db().transaction(async (tx) => {
    await assertOpen(tx, campaignId);
    if (!(await spendInvite(tx, inv.id))) throw new ActionError('This invite is no longer open.', 'conflict');
    const [was] = await tx
      .select({ status: campaignCreators.status })
      .from(campaignCreators)
      .where(and(eq(campaignCreators.campaignId, campaignId), eq(campaignCreators.creatorId, creatorId)))
      .limit(1)
      .for('update');
    // already on it (through an invite link, or the app): the day they joined, and so their retainer, stays
    if (was?.status === 'active') return;
    if (was?.status === 'removed') throw new ActionError('This invite is no longer open.', 'conflict');
    const updated = await tx
      .update(campaignCreators)
      .set({ status: 'active', joinedAt: new Date() })
      .where(and(eq(campaignCreators.campaignId, campaignId), eq(campaignCreators.creatorId, creatorId)))
      .returning({ c: campaignCreators.creatorId });
    if (!updated.length) {
      const [c] = await tx.select({ slug: creators.slug }).from(creators).where(eq(creators.id, creatorId));
      await tx
        .insert(campaignCreators)
        .values({ campaignId, creatorId, status: 'active', aaAdgroupId: c.slug.slice(0, 60), joinedAt: new Date() });
    }
    const [info] = (await tx.execute(sql`
      select c.name as campaign, b.name as brand, b.id as brand_id, cr.name as creator, cr.slug
      from campaigns c join brands b on b.id = c.brand_id, creators cr
      where c.id = ${campaignId} and cr.id = ${creatorId}`)) as unknown as {
      campaign: string;
      brand: string;
      brand_id: string;
      creator: string;
      slug: string;
    }[];
    await audit(tx, viewer, {
      action: 'campaign.join',
      entityType: 'campaign',
      entityId: campaignId,
      brandId: info.brand_id,
      after: { creatorId },
    });
    await queueDiscord(tx, {
      event: 'step',
      title: 'Onboarding: joined a campaign',
      lines: [`**${info.creator}** accepted the invite to ${info.campaign} (${info.brand}).`],
      url: env().APP_URL + '/admin/creators/' + info.slug,
    });
  });
  return { campaignId, creatorId };
}

/** A signed-in creator answers an invite from inside the app (their campaign page), not the email link: accept
    joins the campaign (their links follow), decline leaves it. The invite email's link stops working either way. */
export async function answerCampaignInvite(
  viewer: Viewer,
  campaignId: string,
  answer: 'accept' | 'decline',
): Promise<{ campaignId: string; creatorId: string }> {
  if (viewer.role !== 'creator' || !viewer.creatorId)
    throw new ActionError("You don't have access to that.", 'forbidden');
  const creatorId = viewer.creatorId;
  await db().transaction(async (tx) => {
    if (answer === 'accept') await assertOpen(tx, campaignId);
    const done = await tx
      .update(campaignCreators)
      .set(answer === 'accept' ? { status: 'active', joinedAt: new Date() } : { status: 'declined' })
      .where(
        and(
          eq(campaignCreators.campaignId, campaignId),
          eq(campaignCreators.creatorId, creatorId),
          eq(campaignCreators.status, 'invited'),
        ),
      )
      .returning({ c: campaignCreators.creatorId });
    if (!done.length) throw new ActionError('This invite is no longer open.', 'not-found');
    // the emailed link is used up too, so it can't be accepted a second time
    await tx
      .update(invites)
      .set({ acceptedAt: new Date() })
      .where(
        and(
          eq(invites.campaignId, campaignId),
          eq(invites.creatorId, creatorId),
          isNull(invites.acceptedAt),
          isNull(invites.revokedAt),
        ),
      );
    const [info] = (await tx.execute(sql`
      select c.name as campaign, b.name as brand, b.id as brand_id, cr.name as creator, cr.slug
      from campaigns c join brands b on b.id = c.brand_id, creators cr
      where c.id = ${campaignId} and cr.id = ${creatorId}`)) as unknown as {
      campaign: string;
      brand: string;
      brand_id: string;
      creator: string;
      slug: string;
    }[];
    await audit(tx, viewer, {
      action: answer === 'accept' ? 'campaign.join' : 'campaign.decline',
      entityType: 'campaign',
      entityId: campaignId,
      brandId: info.brand_id,
      after: { creatorId },
    });
    await queueDiscord(tx, {
      event: 'step',
      title: answer === 'accept' ? 'Onboarding: joined a campaign' : 'Invite declined',
      lines: [
        `**${info.creator}** ${answer === 'accept' ? 'accepted' : 'declined'} the invite to ${info.campaign} (${info.brand}).`,
      ],
      url: env().APP_URL + '/admin/creators/' + info.slug,
    });
  });
  return { campaignId, creatorId };
}
