/* AIC Creator Platform: taking access away, and giving it back. Each change and its audit row are written in one
   transaction.
   - setUserActive: the AIC team deactivates (or reactivates) any account. A creator's own record follows, as it does
     the other way round (setCreatorActive), so Users and Creators always say the same. A deactivated person
     is signed out at once (their sessions go, and the app treats them as signed out) and can't sign in. Nobody deactivates themselves, and
     the last active admin can't be deactivated.
   - removeTeammate: a brand's owner (or the AIC team) takes someone off the brand, and off its report emails. With no other brand to see, their
     account is deactivated too.
   - setCreatorActive: the AIC team marks a creator inactive (they keep their figures and statements, and can't sign
     in) or active again.
   - removeFromCampaign: the AIC team takes a creator off a campaign: no retainer from it from then, no new links, and
     their links on it end (sales from clicks before then still count, as Amazon reports them). An invite still open
     is closed, so only a new one brings them back; their links then start working again (amazon/links.ts). */
import 'server-only';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  brandMembers,
  campaignCreators,
  campaigns,
  creators,
  invites,
  reportRecipients,
  sessions,
  trackingLinks,
  users,
} from '@/db/schema';
import type { Tx } from '@/db/client';
import { audit } from './audit';
import { db } from './db';
import { ActionError, type Viewer } from './viewer';

async function signOut(tx: Tx, userId: string) {
  await tx.delete(sessions).where(eq(sessions.userId, userId));
}

export async function setUserActive(actor: Viewer, userId: string, active: boolean): Promise<void> {
  if (actor.role !== 'admin') throw new ActionError('Only the AIC team can change who has access.', 'forbidden');
  if (!active && userId === actor.userId) throw new ActionError('You can’t deactivate your own account.');
  await db().transaction(async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.id, userId)).limit(1).for('update');
    if (!u) throw new ActionError('That account no longer exists.', 'not-found');
    if (!!u.deactivatedAt === !active) return;
    if (!active && u.role === 'admin') {
      const [r] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(users)
        .where(and(eq(users.role, 'admin'), isNull(users.deactivatedAt), ne(users.id, userId)));
      if (!r?.n) throw new ActionError('That’s the last active admin: invite another admin first.');
    }
    await tx
      .update(users)
      .set({ deactivatedAt: active ? null : new Date(), updatedAt: new Date() })
      .where(eq(users.id, userId));
    if (u.role === 'creator')
      await tx
        .update(creators)
        .set({ status: active ? 'active' : 'inactive', updatedAt: new Date() })
        .where(and(eq(creators.userId, userId), inArray(creators.status, ['active', 'inactive'])));
    if (!active) await signOut(tx, userId);
    await audit(tx, actor, {
      action: active ? 'user.reactivate' : 'user.deactivate',
      entityType: 'user',
      entityId: userId,
      after: { name: u.name, role: u.role },
    });
  });
}

export async function removeTeammate(actor: Viewer, brandId: string, userId: string): Promise<void> {
  if (userId === actor.userId) throw new ActionError('You can’t remove yourself from the team.');
  await db().transaction(async (tx) => {
    if (actor.role !== 'admin') {
      const [me] = await tx
        .select({ role: brandMembers.role })
        .from(brandMembers)
        .where(and(eq(brandMembers.brandId, brandId), eq(brandMembers.userId, actor.userId)))
        .limit(1);
      if (actor.role !== 'brand' || me?.role !== 'owner')
        throw new ActionError('Only the brand’s owner or the AIC team can remove someone.', 'forbidden');
    }
    const gone = await tx
      .delete(brandMembers)
      .where(and(eq(brandMembers.brandId, brandId), eq(brandMembers.userId, userId)))
      .returning({ userId: brandMembers.userId });
    if (!gone.length) throw new ActionError('That person isn’t on this brand’s team.', 'not-found');
    const [other] = await tx
      .select({ brandId: brandMembers.brandId })
      .from(brandMembers)
      .where(eq(brandMembers.userId, userId))
      .limit(1);
    const [u] = await tx
      .select({ name: users.name, role: users.role, email: users.email })
      .from(users)
      .where(eq(users.id, userId));
    if (u)
      await tx
        .delete(reportRecipients)
        .where(
          and(eq(reportRecipients.brandId, brandId), sql`lower(${reportRecipients.email}) = ${u.email.toLowerCase()}`),
        );
    // nothing left to see: the account goes quiet too
    if (!other && u?.role === 'brand') {
      await tx.update(users).set({ deactivatedAt: new Date(), updatedAt: new Date() }).where(eq(users.id, userId));
      await signOut(tx, userId);
    }
    await audit(tx, actor, {
      action: 'brand_member.remove',
      entityType: 'user',
      entityId: userId,
      brandId,
      after: { name: u?.name ?? null },
    });
  });
}

export async function setCreatorActive(actor: Viewer, creatorId: string, active: boolean): Promise<void> {
  if (actor.role !== 'admin') throw new ActionError('Only the AIC team can change a creator’s status.', 'forbidden');
  await db().transaction(async (tx) => {
    const [c] = await tx.select().from(creators).where(eq(creators.id, creatorId)).limit(1).for('update');
    if (!c) throw new ActionError('That creator no longer exists.', 'not-found');
    if (c.status === (active ? 'active' : 'inactive')) return;
    if (c.status !== 'active' && c.status !== 'inactive')
      throw new ActionError('Only a creator who has joined can be marked active or inactive.');
    await tx
      .update(creators)
      .set({ status: active ? 'active' : 'inactive', updatedAt: new Date() })
      .where(eq(creators.id, creatorId));
    if (c.userId) {
      await tx
        .update(users)
        .set({ deactivatedAt: active ? null : new Date(), updatedAt: new Date() })
        .where(eq(users.id, c.userId));
      if (!active) await signOut(tx, c.userId);
    }
    await audit(tx, actor, {
      action: active ? 'creator.reactivate' : 'creator.deactivate',
      entityType: 'creator',
      entityId: creatorId,
      after: { name: c.name },
    });
  });
}

export async function removeFromCampaign(actor: Viewer, campaignId: string, creatorId: string): Promise<void> {
  if (actor.role !== 'admin') throw new ActionError('Only the AIC team can change who’s on a campaign.', 'forbidden');
  await db().transaction(async (tx) => {
    const [c] = await tx
      .select({ brandId: campaigns.brandId, name: campaigns.name })
      .from(campaigns)
      .where(eq(campaigns.id, campaignId))
      .limit(1);
    if (!c) throw new ActionError('That campaign no longer exists.', 'not-found');
    const done = await tx
      .update(campaignCreators)
      .set({ status: 'removed' })
      .where(
        and(
          eq(campaignCreators.campaignId, campaignId),
          eq(campaignCreators.creatorId, creatorId),
          ne(campaignCreators.status, 'removed'),
        ),
      )
      .returning({ creatorId: campaignCreators.creatorId });
    if (!done.length) throw new ActionError('That creator isn’t on this campaign.', 'not-found');
    await tx
      .update(trackingLinks)
      .set({ endedAt: new Date() })
      .where(
        and(
          eq(trackingLinks.campaignId, campaignId),
          eq(trackingLinks.creatorId, creatorId),
          isNull(trackingLinks.endedAt),
        ),
      );
    await tx
      .update(invites)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(invites.campaignId, campaignId),
          eq(invites.creatorId, creatorId),
          isNull(invites.acceptedAt),
          isNull(invites.revokedAt),
        ),
      );
    const [cr] = await tx.select({ name: creators.name }).from(creators).where(eq(creators.id, creatorId));
    await audit(tx, actor, {
      action: 'campaign.remove_creator',
      entityType: 'creator',
      entityId: creatorId,
      brandId: c.brandId,
      after: { name: cr?.name ?? null, campaign: c.name },
    });
  });
}
