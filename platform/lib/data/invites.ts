/* AIC Creator Platform: what the invite and onboarding pages show for an invite token. Public pages, so the token is
   the only key: a missing, used, withdrawn or expired token shows the "link expired" state, and nothing about the
   invite is shown without a valid one. */
import 'server-only';
import { and, desc, eq } from 'drizzle-orm';
import { amazonConnections, brands, campaignCreators, campaigns, creators } from '@/db/schema';
import { db } from '@/lib/server/db';
import { productPhoto, shortDate } from '@/lib/server/display';
import { findInvite } from '@/lib/server/invites';
import { closedCampaign } from '@/lib/server/campaign-invites';
import { campaignRates, creatorCampaignRates, creatorCampaignTerms } from '@/lib/server/rates';
import type { PlacementKind } from '@/lib/types';

export interface OnboardingInvite {
  token: string;
  email: string;
  name: string;
  /** the campaign the invite brings them into, when there is one */
  campaign: string | null;
  brand: string | null;
  /** commission percent per placement: what this creator is offered on the campaign; null with no campaign yet */
  rates: Record<PlacementKind, number> | null;
}

const pct = (bps: number) => Math.round(bps) / 100;

/** creator onboarding (/onboarding/creator?t=) */
export async function getCreatorOnboarding(token: string | undefined): Promise<OnboardingInvite | null> {
  const inv = await findInvite(token, 'creator');
  if (!inv) return null;
  if (inv.campaignId) {
    const [c] = await db()
      .select({
        name: campaigns.name,
        brand: brands.name,
        status: campaigns.status,
        endsOn: campaigns.endsOn,
        brandArchivedAt: brands.archivedAt,
      })
      .from(campaigns)
      .innerJoin(brands, eq(brands.id, campaigns.brandId))
      .where(eq(campaigns.id, inv.campaignId))
      .limit(1);
    if (c && !closedCampaign(c))
      return {
        token: token!,
        email: inv.email,
        name: inv.name ?? '',
        campaign: c.name,
        brand: c.brand,
        rates: inv.creatorId
          ? await creatorCampaignRates(inv.creatorId, inv.campaignId)
          : await campaignRates(inv.campaignId),
      };
  }
  return {
    token: token!,
    email: inv.email,
    name: inv.name ?? '',
    campaign: null,
    brand: null,
    rates: null,
  };
}

export interface BrandOnboardingInvite {
  token: string;
  email: string;
  name: string;
  brand: string;
  /** the Amazon Ads profiles and marketplaces to choose from, once the brand has connected */
  profiles: string[];
  marketplaces: string[];
}

async function amazonChoices(brandId: string): Promise<{ profiles: string[]; marketplaces: string[] }> {
  const [b] = await db()
    .select({ marketplace: brands.marketplace })
    .from(brands)
    .where(eq(brands.id, brandId))
    .limit(1);
  const [c] = await db()
    .select({ profileName: amazonConnections.profileName })
    .from(amazonConnections)
    .where(eq(amazonConnections.brandId, brandId))
    .limit(1);
  const mk = b?.marketplace ?? 'amazon.com';
  return { profiles: c?.profileName ? [c.profileName] : [], marketplaces: [mk[0].toUpperCase() + mk.slice(1)] };
}

/** brand onboarding (/onboarding/brand?t=) */
export async function getBrandOnboarding(token: string | undefined): Promise<BrandOnboardingInvite | null> {
  const inv = await findInvite(token, 'brand-user');
  if (!inv?.brandId) return null;
  const [b] = await db().select({ name: brands.name }).from(brands).where(eq(brands.id, inv.brandId)).limit(1);
  if (!b) return null;
  return {
    token: token!,
    email: inv.email,
    name: inv.name ?? '',
    brand: b.name,
    ...(await amazonChoices(inv.brandId)),
  };
}

/** the same view for a brand user who is already signed in (after the account step, and back from Amazon) */
export async function getBrandOnboardingForViewer(): Promise<BrandOnboardingInvite | null> {
  const { activeBrandId, getViewer } = await import('@/lib/server/viewer');
  const v = await getViewer();
  if (!v || v.role !== 'brand') return null;
  const brandId = await activeBrandId(v);
  if (!brandId) return null;
  const [b] = await db().select({ name: brands.name }).from(brands).where(eq(brands.id, brandId)).limit(1);
  if (!b) return null;
  return { token: '', email: v.email, name: v.name, brand: b.name, ...(await amazonChoices(brandId)) };
}

/** an admin invite on the Set a password page (/reset-password?invite=) */
export async function getAdminInvite(token: string | undefined): Promise<{ email: string } | null> {
  const inv = await findInvite(token, 'admin');
  return inv ? { email: inv.email } : null;
}

/** the dates line for a campaign: "Oct 6 to Dec 31" */
export function campaignDates(startsOn: string, endsOn: string | null): string {
  return shortDate(startsOn) + (endsOn ? ' to ' + shortDate(endsOn) : '');
}

/** The same view for a creator who is already signed in (after the first step spends the invite, the page
    re-renders on their session): their own email and name, and their latest campaign if they have one. */
export async function getCreatorOnboardingForViewer(): Promise<OnboardingInvite | null> {
  const { getViewer } = await import('@/lib/server/viewer');
  const v = await getViewer();
  if (!v || v.role !== 'creator' || !v.creatorId) return null;
  const [c] = await db()
    .select({ id: campaigns.id, name: campaigns.name, brand: brands.name })
    .from(campaignCreators)
    .innerJoin(campaigns, eq(campaigns.id, campaignCreators.campaignId))
    .innerJoin(brands, eq(brands.id, campaigns.brandId))
    .where(and(eq(campaignCreators.creatorId, v.creatorId), eq(campaignCreators.status, 'active')))
    .orderBy(desc(campaignCreators.joinedAt))
    .limit(1);
  return {
    token: '',
    email: v.email,
    name: v.name,
    campaign: c?.name ?? null,
    brand: c?.brand ?? null,
    rates: c ? await creatorCampaignRates(v.creatorId, c.id) : null,
  };
}

export interface CampaignInviteView {
  token: string;
  /** a one-person invite (?t=) or a reusable invite link (?l=) */
  kind?: 'invite' | 'link';
  /** accept: signed in as the invited creator. sign-in: they have an account but aren't signed in. create: no
      account yet (the same link sets one up). other-account: someone else is signed in. */
  mode: 'accept' | 'sign-in' | 'create' | 'other-account';
  inv: {
    brand: string;
    campaign: string;
    campaignId: string;
    product: string;
    productAlt: string;
    forName: string;
    forHandle: string;
    rates: Record<PlacementKind, number>;
  };
  brief: {
    startsOn: string;
    endsOn: string;
    product: { name: string };
    brief: string;
    deliverables: string[];
    /** dollars */
    retainer: number;
  };
  message: string | null;
}

/** /invite?t=<token>: a campaign invite for one creator, with the terms offered to them */
export async function getCampaignInviteView(token: string | undefined): Promise<CampaignInviteView | null> {
  const invite = await findInvite(token, 'creator');
  if (!invite?.campaignId || !invite.creatorId) return null;
  const [row] = await db()
    .select({
      campaignId: campaigns.id,
      campaign: campaigns.name,
      brandId: campaigns.brandId,
      brand: brands.name,
      productName: campaigns.productName,
      productImageKey: campaigns.productImageKey,
      brief: campaigns.brief,
      deliverables: campaigns.deliverables,
      startsOn: campaigns.startsOn,
      endsOn: campaigns.endsOn,
      creatorName: creators.name,
      handle: creators.handle,
      creatorUserId: creators.userId,
      status: campaigns.status,
      brandArchivedAt: brands.archivedAt,
    })
    .from(campaigns)
    .innerJoin(brands, eq(brands.id, campaigns.brandId))
    .innerJoin(creators, eq(creators.id, invite.creatorId))
    .where(eq(campaigns.id, invite.campaignId))
    .limit(1);
  if (!row || closedCampaign(row)) return null;
  // the terms offered for this campaign, as the creator's own pages and the statements read them
  const terms = await creatorCampaignTerms(invite.creatorId, row.campaignId);
  const { getViewer } = await import('@/lib/server/viewer');
  const v = await getViewer();
  const mode: CampaignInviteView['mode'] =
    v?.role === 'creator' && v.creatorId === invite.creatorId
      ? 'accept'
      : row.creatorUserId
        ? v
          ? 'other-account'
          : 'sign-in'
        : v
          ? 'other-account'
          : 'create';
  return {
    token: token!,
    mode,
    inv: {
      brand: row.brand,
      campaign: row.campaign,
      campaignId: row.campaignId,
      product: productPhoto(row.productImageKey, row.campaignId),
      productAlt: row.productName,
      forName: row.creatorName,
      forHandle: row.handle ?? '',
      rates: terms.rates,
    },
    brief: {
      startsOn: shortDate(row.startsOn),
      endsOn: row.endsOn ? shortDate(row.endsOn) : 'no end date',
      product: { name: row.productName },
      brief: row.brief,
      deliverables: row.deliverables,
      retainer: terms.retainer,
    },
    message: invite.message,
  };
}

/** /invite?l=<token>: a reusable invite link, with its terms; anyone with an AIC creator account may join */
export async function getInviteLinkView(token: string | undefined): Promise<CampaignInviteView | null> {
  const { findInviteLink } = await import('@/lib/server/invite-links');
  const link = await findInviteLink(token);
  if (!link) return null;
  const [row] = await db()
    .select({
      campaign: campaigns.name,
      brand: brands.name,
      productName: campaigns.productName,
      productImageKey: campaigns.productImageKey,
      brief: campaigns.brief,
      deliverables: campaigns.deliverables,
      startsOn: campaigns.startsOn,
      endsOn: campaigns.endsOn,
      status: campaigns.status,
      brandArchivedAt: brands.archivedAt,
    })
    .from(campaigns)
    .innerJoin(brands, eq(brands.id, campaigns.brandId))
    .where(eq(campaigns.id, link.campaignId))
    .limit(1);
  if (!row || closedCampaign(row)) return null;
  const { getViewer } = await import('@/lib/server/viewer');
  const v = await getViewer();
  return {
    token: token!,
    kind: 'link',
    mode: !v ? 'sign-in' : v.role === 'creator' ? 'accept' : 'other-account',
    inv: {
      brand: row.brand,
      campaign: row.campaign,
      campaignId: link.campaignId,
      product: productPhoto(row.productImageKey, link.campaignId),
      productAlt: row.productName,
      forName: '',
      forHandle: '',
      rates: {
        manychat: pct(link.rateManychatBps),
        'link-in-bio': pct(link.rateLinkInBioBps),
        'facebook-bio-button': pct(link.rateFbBioBps),
        'manychat-growth': pct(link.rateManychatGrowthBps),
      },
    },
    brief: {
      startsOn: shortDate(row.startsOn),
      endsOn: row.endsOn ? shortDate(row.endsOn) : 'no end date',
      product: { name: row.productName },
      brief: row.brief,
      deliverables: row.deliverables,
      retainer: link.retainerCents / 100,
    },
    message: null,
  };
}
