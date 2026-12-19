/* AIC Creator Platform: reusable campaign invite links. One link lets creators who already have an AIC account
   join a campaign on set terms until its cap, its expiry or a revoke. The token is random; lookups use its hash, and
   it's also kept encrypted so an admin can copy the link again. The cap holds under a rush: the count goes up in one
   statement that only succeeds while used < cap. Joining saves the link's terms as the creator's rates for that
   campaign (rates are per campaign) and makes their tracking links. */
import 'server-only';
import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { brands, campaignCreators, campaigns, commissionRules, creators, inviteLinks, invites } from '@/db/schema';
import type { InviteLink } from '@/lib/types';
import { ensureLinks } from './amazon/links';
import { audit } from './audit';
import { closedCampaign } from './campaign-invites';
import { decryptSecret, encryptSecret, hashToken, newToken } from './crypto';
import { db } from './db';
import { shortDate } from './display';
import { env } from './env';
import { queueDiscord } from './notify';
import { ActionError, type Viewer } from './viewer';

const pct = (bps: number) => bps / 100;

export interface LinkTerms {
  cap: number;
  expiresAt: Date;
  template: string;
  /** basis points */
  rates: { manychat: number; linkInBio: number; fbBio: number; growth: number };
  retainerCents: number;
}

function toView(row: typeof inviteLinks.$inferSelect, token: string): InviteLink {
  return {
    id: row.id,
    url: '/invite?l=' + encodeURIComponent(token),
    used: row.used,
    cap: row.cap,
    expiresOn: shortDate(row.expiresAt),
    template: row.template,
    rates: {
      manychat: pct(row.rateManychatBps),
      'link-in-bio': pct(row.rateLinkInBioBps),
      'facebook-bio-button': pct(row.rateFbBioBps),
      'manychat-growth': pct(row.rateManychatGrowthBps),
    },
    retainer: row.retainerCents ? row.retainerCents / 100 : undefined,
    revoked: !!row.revokedAt || row.expiresAt < new Date(),
  };
}

export async function listCampaignInviteLinks(campaignId: string): Promise<InviteLink[]> {
  const rows = await db()
    .select()
    .from(inviteLinks)
    .where(eq(inviteLinks.campaignId, campaignId))
    .orderBy(desc(inviteLinks.createdAt))
    .limit(50);
  return Promise.all(rows.map(async (r) => toView(r, await decryptSecret(r.tokenEnc, 'invite-link:' + r.campaignId))));
}

export async function createInviteLink(actor: Viewer, campaignId: string, t: LinkTerms): Promise<InviteLink> {
  if (actor.role !== 'admin') throw new ActionError('Only the AIC team can make invite links.', 'forbidden');
  if (t.cap < 1 || t.cap > 500) throw new ActionError('Use a cap from 1 to 500.');
  if (t.expiresAt <= new Date()) throw new ActionError('Choose an expiry in the future.');
  if (!t.retainerCents && Object.values(t.rates).every((r) => r === 0))
    throw new ActionError('This link would pay nothing. Set the campaign’s rates in Commission rules first.');
  const token = newToken(16);
  return db().transaction(async (tx) => {
    const [c] = await tx
      .select({ brandId: campaigns.brandId, status: campaigns.status })
      .from(campaigns)
      .where(eq(campaigns.id, campaignId))
      .limit(1);
    if (!c || c.status === 'archived') throw new ActionError('That campaign isn’t open.', 'not-found');
    const [row] = await tx
      .insert(inviteLinks)
      .values({
        campaignId,
        tokenHash: await hashToken(token),
        tokenEnc: await encryptSecret(token, 'invite-link:' + campaignId),
        cap: t.cap,
        expiresAt: t.expiresAt,
        template: t.template.slice(0, 200),
        rateManychatBps: t.rates.manychat,
        rateLinkInBioBps: t.rates.linkInBio,
        rateFbBioBps: t.rates.fbBio,
        rateManychatGrowthBps: t.rates.growth,
        retainerCents: t.retainerCents,
        createdBy: actor.userId,
      })
      .returning();
    await audit(tx, actor, {
      action: 'invite_link.create',
      entityType: 'invite_link',
      entityId: row.id,
      brandId: c.brandId,
      after: {
        campaignId,
        cap: t.cap,
        expiresAt: t.expiresAt.toISOString(),
        rates: t.rates,
        retainerCents: t.retainerCents,
      },
    });
    return toView(row, token);
  });
}

export async function revokeInviteLink(actor: Viewer, id: string): Promise<void> {
  if (actor.role !== 'admin') throw new ActionError('Only the AIC team can revoke invite links.', 'forbidden');
  await db().transaction(async (tx) => {
    const done = await tx
      .update(inviteLinks)
      .set({ revokedAt: new Date() })
      .where(and(eq(inviteLinks.id, id), isNull(inviteLinks.revokedAt)))
      .returning({ campaignId: inviteLinks.campaignId });
    if (done.length) await audit(tx, actor, { action: 'invite_link.revoke', entityType: 'invite_link', entityId: id });
  });
}

/** the open link a token belongs to, or null */
export async function findInviteLink(token: string | undefined | null) {
  if (!token || token.length < 16 || token.length > 100) return null;
  const [row] = await db()
    .select()
    .from(inviteLinks)
    .where(
      and(
        eq(inviteLinks.tokenHash, await hashToken(token)),
        isNull(inviteLinks.revokedAt),
        gt(inviteLinks.expiresAt, new Date()),
        lt(inviteLinks.used, inviteLinks.cap),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** a signed-in creator joins through a link: one use counted, active on the campaign, the link's terms saved */
export async function joinWithLink(viewer: Viewer, token: string): Promise<{ campaignId: string }> {
  if (viewer.role !== 'creator' || !viewer.creatorId)
    throw new ActionError('Sign in with your creator account to join.', 'forbidden');
  const creatorId = viewer.creatorId;
  const link = await findInviteLink(token);
  if (!link) throw new ActionError('This invite link is no longer open.', 'not-found');
  const campaignId = link.campaignId;
  await db().transaction(async (tx) => {
    const [already] = await tx
      .select({ status: campaignCreators.status })
      .from(campaignCreators)
      .where(and(eq(campaignCreators.campaignId, campaignId), eq(campaignCreators.creatorId, creatorId)))
      .limit(1);
    if (already?.status === 'active')
      throw new ActionError('You’re already on this campaign. Your links are on the Links page.', 'conflict');
    // the AIC team took them off: an open link doesn't undo that, a new invite does
    if (already?.status === 'removed')
      throw new ActionError('You’re no longer on this campaign. Ask the AIC team for a new invite.', 'forbidden');
    const [open] = await tx
      .select({ status: campaigns.status, endsOn: campaigns.endsOn, brandArchivedAt: brands.archivedAt })
      .from(campaigns)
      .innerJoin(brands, eq(brands.id, campaigns.brandId))
      .where(eq(campaigns.id, campaignId))
      .limit(1);
    const closed = open ? closedCampaign(open) : 'This campaign no longer exists.';
    if (closed) throw new ActionError(closed, 'conflict');
    const counted = await tx
      .update(inviteLinks)
      .set({ used: sql`${inviteLinks.used} + 1` })
      .where(
        and(
          eq(inviteLinks.id, link.id),
          isNull(inviteLinks.revokedAt),
          gt(inviteLinks.expiresAt, new Date()),
          lt(inviteLinks.used, inviteLinks.cap),
        ),
      )
      .returning({ used: inviteLinks.used });
    if (!counted.length) throw new ActionError('This invite link is no longer open.', 'conflict');
    const [c] = await tx
      .select({
        slug: creators.slug,
        name: creators.name,
        brandId: campaigns.brandId,
        campaign: campaigns.name,
        brand: brands.name,
      })
      .from(creators)
      .innerJoin(campaigns, eq(campaigns.id, campaignId))
      .innerJoin(brands, eq(brands.id, campaigns.brandId))
      .where(eq(creators.id, creatorId))
      .limit(1);
    if (already) {
      await tx
        .update(campaignCreators)
        .set({ status: 'active', joinedAt: new Date(), inviteLinkId: link.id })
        .where(and(eq(campaignCreators.campaignId, campaignId), eq(campaignCreators.creatorId, creatorId)));
    } else {
      await tx.insert(campaignCreators).values({
        campaignId,
        creatorId,
        status: 'active',
        aaAdgroupId: c.slug.slice(0, 60),
        joinedAt: new Date(),
        inviteLinkId: link.id,
      });
    }
    const today = new Date().toISOString().slice(0, 10);
    const linkRates = {
      rateManychatBps: link.rateManychatBps,
      rateLinkInBioBps: link.rateLinkInBioBps,
      rateFbBioBps: link.rateFbBioBps,
      rateManychatGrowthBps: link.rateManychatGrowthBps,
    };
    // a link that sets no commission doesn't take away what this creator was already offered for the campaign
    const [offered] = await tx
      .select({
        rateManychatBps: commissionRules.rateManychatBps,
        rateLinkInBioBps: commissionRules.rateLinkInBioBps,
        rateFbBioBps: commissionRules.rateFbBioBps,
        rateManychatGrowthBps: commissionRules.rateManychatGrowthBps,
        retainerCents: commissionRules.retainerCents,
      })
      .from(commissionRules)
      .where(and(eq(commissionRules.campaignId, campaignId), eq(commissionRules.creatorId, creatorId)))
      .orderBy(desc(commissionRules.effectiveFrom))
      .limit(1);
    const terms =
      offered && Object.values(linkRates).every((r) => r === 0)
        ? { ...offered, retainerCents: link.retainerCents || offered.retainerCents }
        : { ...linkRates, retainerCents: link.retainerCents };
    await tx
      .insert(commissionRules)
      .values({
        brandId: c.brandId,
        campaignId,
        creatorId,
        effectiveFrom: today,
        ...terms,
        note: 'Joined through an invite link',
        createdBy: viewer.userId,
      })
      .onConflictDoUpdate({
        target: [
          commissionRules.brandId,
          commissionRules.campaignId,
          commissionRules.creatorId,
          commissionRules.effectiveFrom,
        ],
        set: terms,
      });
    // an emailed invite to the same campaign is answered by this too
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
    await audit(tx, viewer, {
      action: 'campaign.join_link',
      entityType: 'campaign',
      entityId: campaignId,
      brandId: c.brandId,
      after: { creatorId, inviteLinkId: link.id },
    });
    await queueDiscord(tx, {
      event: 'step',
      title: 'Onboarding: joined a campaign',
      lines: [`**${c.name}** joined ${c.campaign} (${c.brand}) through an invite link.`],
      url: env().APP_URL + '/admin/creators/' + c.slug,
    });
    await ensureLinks(tx, campaignId, creatorId);
  });
  return { campaignId };
}
