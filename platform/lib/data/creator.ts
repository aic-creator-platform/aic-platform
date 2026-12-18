/* AIC Creator Platform: queries behind the creator screens, from the database.

   Every function works on one creator. A creator only ever gets their own records: the id or slug a page passes
   must be theirs (assertCreator), anything else is refused. An admin may open any creator. The id STANDIN names
   (lib/routes.ts) is also the public Home's example creator: anyone who may not see that record gets the fixed
   example figures at the end of this file instead, never a real person's.

   Figures follow the money rules (lib/server/money): commission is the creator's rate in
   force on each day times that day's sales base, rounded once per link and rate; a day is final once its 14-day
   window has closed (day + 14 < today); the retainer is the creator's own for the month. Home's period is the 30
   days to yesterday. Sales and clicks on links Amazon still hides (under 10 clicks) count in every total, priced as
   the statements price them (lib/server/money/hidden.ts). */
import 'server-only';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lte } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import {
  adjustments,
  amazonConnections,
  brands,
  campaignCreators,
  campaigns,
  creatorPlacements,
  creators,
  invites,
  linkDailyMetrics,
  statementLines,
  statements,
  trackingLinks,
} from '@/db/schema';
import { MONTHS_LONG } from '@/lib/format';
import { HIDDEN_LINKS_NOTE } from '@/lib/placements';
import { STANDIN } from '@/lib/routes';
import { db } from '@/lib/server/db';
import { productPhoto, shortDate } from '@/lib/server/display';
import { initialsOf } from '@/lib/server/me';
import { getMoneySettings, type MoneySettings } from '@/lib/server/money/config';
import {
  addDays,
  ATTRIBUTION_DAYS,
  dayLabel,
  monthOf,
  monthWindow,
  parseMonth,
  todayIn,
} from '@/lib/server/money/dates';
import { hiddenRateBps, hiddenRows } from '@/lib/server/money/hidden';
import { commissionCents } from '@/lib/server/money/maths';
import { activeKey, loadRuleBook, type RuleBook } from '@/lib/server/money/rules';
import { isUuid } from '@/lib/server/money/sqlx';
import { activeCampaigns } from '@/lib/server/money/statements';
import { creatorCampaignRates } from '@/lib/server/rates';
import { ActionError, assertCreator, getViewer } from '@/lib/server/viewer';
import { COMMISSION, COMMISSION_P, FINAL_DAYS } from './standins';
import type {
  CampaignInvite,
  CreatorEarningsSummary,
  CreatorLinkGroup,
  CreatorPlacementEarning,
  CreatorSummary,
  EarningsSeries,
  NextPayout,
  PlacementKind,
  StatementDoc,
} from '@/lib/types';

/* ==== Who: the creator a screen asks about ==== */

export const CREATOR_PLACE_ORDER: PlacementKind[] = [
  'manychat',
  'manychat-growth',
  'link-in-bio',
  'facebook-bio-button',
];

/** a statement's lines in placement order, the hidden links' line last */
const lineOrder = (p: PlacementKind | null) => (p ? CREATOR_PLACE_ORDER.indexOf(p) : CREATOR_PLACE_ORDER.length);

const PAYOUT_NAME: Record<'paypal' | 'bank' | 'wise', string> = {
  paypal: 'PayPal',
  bank: 'Bank transfer',
  wise: 'Wise',
};

export interface CreatorRecord {
  id: string;
  slug: string;
  name: string;
  email: string;
  handle: string | null;
  photoKey: string | null;
  status: 'applied' | 'invited' | 'active' | 'inactive';
  payoutMethod: 'paypal' | 'bank' | 'wise' | null;
  payoutEmail: string | null;
}

const creatorBy = cache(async (key: string): Promise<CreatorRecord | null> => {
  if (!key) return null;
  const [c] = await db()
    .select({
      id: creators.id,
      slug: creators.slug,
      name: creators.name,
      email: creators.email,
      handle: creators.handle,
      photoKey: creators.photoKey,
      status: creators.status,
      payoutMethod: creators.payoutMethod,
      payoutEmail: creators.payoutEmail,
    })
    .from(creators)
    .where(isUuid(key) ? eq(creators.id, key) : eq(creators.slug, key))
    .limit(1);
  return c ?? null;
});

/** The creator record behind an id or slug, once the signed-in viewer may see it: a creator their own, an admin
    anyone. With `example`, the STANDIN id answers null for anyone else (the caller shows the example). Everyone
    else is refused. */
export async function creatorFor(key: string, example = false): Promise<CreatorRecord | null> {
  const v = await getViewer();
  if (v?.role === 'creator' && v.creatorId) {
    const own = await creatorBy(v.creatorId);
    if (own && (key === own.id || key === own.slug)) {
      assertCreator(v, own.id);
      return own;
    }
  } else if (v?.role === 'admin') {
    const c = await creatorBy(key);
    if (c) return c;
    if (!(example && key === STANDIN.creatorId)) notFound();
  }
  if (example && key === STANDIN.creatorId) return null;
  if (!v) throw new ActionError('Your session has ended. Sign in again.', 'unauthenticated');
  throw new ActionError("You don't have access to that.", 'forbidden');
}

async function mustCreator(key: string): Promise<CreatorRecord> {
  const c = await creatorFor(key);
  if (!c) throw new ActionError("You don't have access to that.", 'forbidden');
  return c;
}

/* ==== The calendar: today, Home's 30 days, which days are final ==== */

export interface CreatorMoneyDay {
  settings: MoneySettings;
  today: string;
  /** the 30 days to yesterday */
  from: string;
  to: string;
  days: string[];
  /** the last final day: day + 14 < today */
  finalThrough: string;
}

export const creatorMoneyDay = cache(async (): Promise<CreatorMoneyDay> => {
  const settings = await getMoneySettings();
  const today = todayIn(settings.timezone);
  const from = addDays(today, -30);
  return {
    settings,
    today,
    from,
    to: addDays(today, -1),
    days: Array.from({ length: 30 }, (_, i) => addDays(from, i)),
    finalThrough: addDays(today, -(ATTRIBUTION_DAYS + 1)),
  };
});

/** "Nov 7 to Dec 6" */
export async function creatorPeriodRange(): Promise<string> {
  const d = await creatorMoneyDay();
  return shortDate(d.from) + ' to ' + shortDate(d.to);
}

/* ==== Campaigns the creator is on ==== */

export interface CreatorEnrolment {
  /** the address on the creator's screens: the campaign's slug, or its id when two of their campaigns share one */
  key: string;
  campaignId: string;
  slug: string;
  name: string;
  brandId: string;
  brand: string;
  startsOn: string;
  endsOn: string | null;
  status: 'invited' | 'active' | 'declined' | 'removed';
  productName: string;
  productImageKey: string | null;
  brief: string;
  dos: string[];
  donts: string[];
  deliverables: string[];
  /** the brand's Amazon Ads connection can make links */
  amazonReady: boolean;
  /** the campaign has its Amazon product page, which links point to */
  hasProduct: boolean;
  /** live: on it and running. invited: an invite is open. ended: it ended, or they left it. null: not shown */
  phase: 'live' | 'invited' | 'ended' | null;
}

export const creatorEnrolments = cache(async (creatorId: string): Promise<CreatorEnrolment[]> => {
  const { today } = await creatorMoneyDay();
  const [rows, open] = await Promise.all([
    db()
      .select({
        campaignId: campaigns.id,
        slug: campaigns.slug,
        name: campaigns.name,
        brandId: campaigns.brandId,
        brand: brands.name,
        brandArchivedAt: brands.archivedAt,
        campaignStatus: campaigns.status,
        startsOn: campaigns.startsOn,
        endsOn: campaigns.endsOn,
        status: campaignCreators.status,
        productName: campaigns.productName,
        productUrl: campaigns.productUrl,
        productImageKey: campaigns.productImageKey,
        brief: campaigns.brief,
        dos: campaigns.dos,
        donts: campaigns.donts,
        deliverables: campaigns.deliverables,
        amazonStatus: amazonConnections.status,
        profileId: amazonConnections.profileId,
      })
      .from(campaignCreators)
      .innerJoin(campaigns, eq(campaigns.id, campaignCreators.campaignId))
      .innerJoin(brands, eq(brands.id, campaigns.brandId))
      .leftJoin(amazonConnections, eq(amazonConnections.brandId, campaigns.brandId))
      .where(eq(campaignCreators.creatorId, creatorId))
      .orderBy(asc(campaigns.startsOn), asc(campaigns.name)),
    db()
      .select({ campaignId: invites.campaignId })
      .from(invites)
      .where(
        and(
          eq(invites.creatorId, creatorId),
          eq(invites.kind, 'creator'),
          isNull(invites.acceptedAt),
          isNull(invites.revokedAt),
          gt(invites.expiresAt, new Date()),
        ),
      ),
  ]);
  const invited = new Set(open.map((o) => o.campaignId));
  const slugs = new Map<string, number>();
  for (const r of rows) slugs.set(r.slug, (slugs.get(r.slug) ?? 0) + 1);
  return rows.map((r) => {
    const over = r.campaignStatus === 'archived' || !!r.brandArchivedAt || (r.endsOn !== null && r.endsOn < today);
    const phase: CreatorEnrolment['phase'] =
      r.status === 'active'
        ? over
          ? 'ended'
          : r.campaignStatus === 'active'
            ? 'live'
            : null
        : r.status === 'removed'
          ? 'ended'
          : r.status === 'invited' && !over && invited.has(r.campaignId)
            ? 'invited'
            : null;
    return {
      key: (slugs.get(r.slug) ?? 0) > 1 ? r.campaignId : r.slug,
      campaignId: r.campaignId,
      slug: r.slug,
      name: r.name,
      brandId: r.brandId,
      brand: r.brand,
      startsOn: r.startsOn,
      endsOn: r.endsOn,
      status: r.status,
      productName: r.productName,
      productImageKey: r.productImageKey,
      brief: r.brief,
      dos: r.dos,
      donts: r.donts,
      deliverables: r.deliverables,
      hasProduct: !!r.productUrl,
      amazonReady:
        (r.amazonStatus === 'connected' || r.amazonStatus === 'failed') && r.profileId !== null && r.profileId !== '',
      phase,
    };
  });
});

/** one of the creator's campaigns by its screen address, slug or id */
export async function creatorEnrolment(creatorId: string, key: string): Promise<CreatorEnrolment | undefined> {
  const list = (await creatorEnrolments(creatorId)).filter((e) => e.phase);
  return list.find((e) => e.key === key) ?? list.find((e) => e.campaignId === key || e.slug === key);
}

/* ==== Links and their daily figures ==== */

export interface CreatorLinkRecord {
  id: string;
  campaignId: string;
  brandId: string;
  placement: PlacementKind;
  url: string;
  endedAt: Date | null;
  createdAt: Date;
}

export const creatorLinks = cache(async (creatorId: string): Promise<CreatorLinkRecord[]> =>
  db()
    .select({
      id: trackingLinks.id,
      campaignId: trackingLinks.campaignId,
      brandId: trackingLinks.brandId,
      placement: trackingLinks.placement,
      url: trackingLinks.url,
      endedAt: trackingLinks.endedAt,
      createdAt: trackingLinks.createdAt,
    })
    .from(trackingLinks)
    .where(eq(trackingLinks.creatorId, creatorId))
    .orderBy(asc(trackingLinks.createdAt)),
);

/** the commission rules for every brand the creator works with, through today */
export const creatorRuleBook = cache(async (creatorId: string): Promise<RuleBook> => {
  const { today } = await creatorMoneyDay();
  const brandIds = [...new Set((await creatorEnrolments(creatorId)).map((e) => e.brandId))];
  return loadRuleBook(db(), { through: today, brandIds });
});

/** Figures for one link or a sum of links. Money in cents. */
export interface CreatorTally {
  clicks: number;
  orders: number;
  ordersSettling: number;
  sales: number;
  salesSettling: number;
  commission: number;
  commissionSettling: number;
}

export interface CreatorLinkTally extends CreatorTally {
  /** Amazon reported the link's latest day as masked: fewer than 10 lifetime clicks, so its figures read zero */
  masked: boolean;
}

export const emptyCreatorTally = (): CreatorTally => ({
  clicks: 0,
  orders: 0,
  ordersSettling: 0,
  sales: 0,
  salesSettling: 0,
  commission: 0,
  commissionSettling: 0,
});

export function addCreatorTally(into: CreatorTally, t: CreatorTally): CreatorTally {
  into.clicks += t.clicks;
  into.orders += t.orders;
  into.ordersSettling += t.ordersSettling;
  into.sales += t.sales;
  into.salesSettling += t.salesSettling;
  into.commission += t.commission;
  into.commissionSettling += t.commissionSettling;
  return into;
}

export interface CreatorPriced {
  perLink: Map<string, CreatorLinkTally>;
  /** per campaign: what Amazon reports for the creator but not for one link (links under 10 clicks) */
  hidden: Map<string, CreatorTally>;
  /** commission by day, in cents (not rounded: for the chart's shape) */
  daily: Map<string, number>;
  /** sales base and rate per placement, for the effective rate */
  byPlacement: Map<PlacementKind, { base: number; commission: number; clicks: number; settling: number }>;
}

/** Prices a creator's links day by day between two days (from null: since the start): the rate in force for the
    creator on each day, settling or final by the 14-day window, rounded once per link, rate and status. The links'
    campaigns' hidden figures are priced with them. */
export async function priceCreatorLinks(
  creatorId: string,
  links: CreatorLinkRecord[],
  from: string | null,
  to: string,
): Promise<CreatorPriced> {
  const out: CreatorPriced = { perLink: new Map(), hidden: new Map(), daily: new Map(), byPlacement: new Map() };
  if (!links.length) return out;
  const [{ settings, finalThrough }, book] = await Promise.all([creatorMoneyDay(), creatorRuleBook(creatorId)]);
  const total = settings.base === 'total';
  const rows = await db()
    .select({
      linkId: linkDailyMetrics.linkId,
      day: linkDailyMetrics.day,
      clicks: linkDailyMetrics.clicks,
      purchases: linkDailyMetrics.purchases,
      totalPurchases: linkDailyMetrics.totalPurchases,
      sales: linkDailyMetrics.salesCents,
      totalSales: linkDailyMetrics.totalSalesCents,
      masked: linkDailyMetrics.masked,
    })
    .from(linkDailyMetrics)
    .where(
      and(
        inArray(
          linkDailyMetrics.linkId,
          links.map((l) => l.id),
        ),
        from ? gte(linkDailyMetrics.day, from) : undefined,
        lte(linkDailyMetrics.day, to),
      ),
    )
    .orderBy(asc(linkDailyMetrics.day));
  const byId = new Map(links.map((l) => [l.id, l]));
  const groups = new Map<string, { linkId: string; rate: number; settling: boolean; base: number }>();
  for (const r of rows) {
    const l = byId.get(r.linkId);
    if (!l) continue;
    const settling = r.day > finalThrough;
    const base = Number(total ? r.totalSales : r.sales);
    const orders = total ? r.totalPurchases : r.purchases;
    const rate = book.ratesFor({ creatorId, brandId: l.brandId, campaignId: l.campaignId, day: r.day }).rates[
      l.placement
    ];
    let t = out.perLink.get(l.id);
    if (!t) out.perLink.set(l.id, (t = { ...emptyCreatorTally(), masked: false }));
    t.clicks += r.clicks;
    t.orders += orders;
    t.sales += base;
    if (settling) {
      t.ordersSettling += orders;
      t.salesSettling += base;
    }
    t.masked = r.masked;
    const gk = l.id + '|' + rate + '|' + settling;
    const g = groups.get(gk);
    if (g) g.base += base;
    else groups.set(gk, { linkId: l.id, rate, settling, base });
    out.daily.set(r.day, (out.daily.get(r.day) ?? 0) + (base * rate) / 10_000);
    const p = out.byPlacement.get(l.placement) ?? { base: 0, commission: 0, clicks: 0, settling: 0 };
    p.base += base;
    p.clicks += r.clicks;
    out.byPlacement.set(l.placement, p);
  }
  for (const g of groups.values()) {
    const cents = commissionCents(g.base, g.rate);
    const t = out.perLink.get(g.linkId)!;
    t.commission += cents;
    if (g.settling) t.commissionSettling += cents;
    const placement = byId.get(g.linkId)!.placement;
    const p = out.byPlacement.get(placement)!;
    p.commission += cents;
    if (g.settling) p.settling += cents;
  }

  const campaignIds = new Set(links.map((l) => l.campaignId));
  const hiddenGroups = new Map<string, { t: CreatorTally; rate: number; settling: boolean; base: number }>();
  for (const h of await hiddenRows(db(), { from, to, base: settings.base, creatorIds: [creatorId] })) {
    if (!campaignIds.has(h.campaignId)) continue;
    const settling = h.day > finalThrough;
    let t = out.hidden.get(h.campaignId);
    if (!t) out.hidden.set(h.campaignId, (t = emptyCreatorTally()));
    t.clicks += h.clicks;
    t.orders += h.orders;
    t.sales += h.baseCents;
    if (settling) {
      t.ordersSettling += h.orders;
      t.salesSettling += h.baseCents;
    }
    if (!h.baseCents) continue;
    const rate = hiddenRateBps(book.ratesFor(h).rates, h.could);
    const gk = h.campaignId + '|' + rate + '|' + settling;
    const g = hiddenGroups.get(gk);
    if (g) g.base += h.baseCents;
    else hiddenGroups.set(gk, { t, rate, settling, base: h.baseCents });
    out.daily.set(h.day, (out.daily.get(h.day) ?? 0) + (h.baseCents * rate) / 10_000);
  }
  for (const g of hiddenGroups.values()) {
    const cents = commissionCents(g.base, g.rate);
    g.t.commission += cents;
    if (g.settling) g.t.commissionSettling += cents;
  }
  return out;
}

/** the creator's links priced over Home's 30 days */
export const creatorWindowFigures = cache(async (creatorId: string): Promise<CreatorPriced> => {
  const [d, links] = await Promise.all([creatorMoneyDay(), creatorLinks(creatorId)]);
  return priceCreatorLinks(creatorId, links, d.from, d.to);
});

/** everything priced, or one campaign's part of it: its links and its hidden figures */
export function creatorTallyOf(
  p: CreatorPriced,
  only?: { campaignId: string; linkIds: ReadonlySet<string> },
): CreatorTally {
  const sum = emptyCreatorTally();
  for (const [id, t] of p.perLink) if (!only || only.linkIds.has(id)) addCreatorTally(sum, t);
  for (const [id, t] of p.hidden) if (!only || only.campaignId === id) addCreatorTally(sum, t);
  return sum;
}

/** rates in percent for one creator on one campaign on a day (12.5, not 1250) */
export function creatorPercentRates(
  book: RuleBook,
  creatorId: string,
  e: CreatorEnrolment,
  day: string,
): Record<PlacementKind, number> {
  const r = book.ratesFor({ creatorId, brandId: e.brandId, campaignId: e.campaignId, day }).rates;
  return {
    manychat: r.manychat / 100,
    'link-in-bio': r['link-in-bio'] / 100,
    'facebook-bio-button': r['facebook-bio-button'] / 100,
    'manychat-growth': r['manychat-growth'] / 100,
  };
}

/** the day a campaign's rates are read on: today, or its last day once it has ended */
export function creatorRateDay(e: CreatorEnrolment, today: string): string {
  return e.endsOn && e.endsOn < today ? e.endsOn : today;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const dollars = (cents: number) => round2(cents / 100);

/* ==== Retainer: the creator's own, for the month most of Home's 30 days fall in ==== */

const retainerOf = cache(async (creatorId: string): Promise<{ month: string; cents: number }> => {
  const d = await creatorMoneyDay();
  const month = monthOf(addDays(d.to, -14));
  const first = month + '-01';
  const saved = await db()
    .select({ cents: statements.retainerCents })
    .from(statements)
    .where(and(eq(statements.creatorId, creatorId), eq(statements.month, first)));
  if (saved.length) return { month, cents: saved.reduce((s, r) => s + Number(r.cents), 0) };
  // no statement yet for the month: worked out from the rules as the statement will be
  const brandIds = [...new Set((await creatorEnrolments(creatorId)).map((e) => e.brandId))];
  if (!brandIds.length) return { month, cents: 0 };
  const win = monthWindow(month, d.today, d.settings.lockAfterDays);
  const [active, book] = await Promise.all([
    activeCampaigns(db(), win, d.settings, { pairs: brandIds.map((brandId) => ({ creatorId, brandId })) }),
    creatorRuleBook(creatorId),
  ]);
  let cents = 0;
  for (const brandId of brandIds) {
    cents += book.retainerFor({
      creatorId,
      brandId,
      firstDay: first,
      activeCampaignIds: active.get(activeKey(creatorId, brandId)) ?? [],
    }).cents;
  }
  return { month, cents };
});

/* ==== The functions the screens call ==== */

/** A creator's commission by day over the 30 days to yesterday, with the estimate for the settling days: their
    final-day run rate, so the last 14 days never read as earnings falling away. `start` is the first day. */
export async function getCreatorEarnings(creatorId: string): Promise<EarningsSeries & { start: string }> {
  const c = await creatorFor(creatorId, true);
  if (!c) return { ...EXAMPLE_EARNINGS };
  const [d, w] = await Promise.all([creatorMoneyDay(), creatorWindowFigures(c.id)]);
  const commission = d.days.map((day) => dollars(w.daily.get(day) ?? 0));
  const finalDays = d.days.filter((day) => day <= d.finalThrough).length;
  const fin = commission.slice(0, finalDays);
  const runRate = fin.length ? fin.reduce((s, v) => s + v, 0) / fin.length : 0;
  return {
    commission,
    commissionProjected: commission.slice(finalDays).map((v) => round2(Math.max(v, runRate))),
    finalDays,
    start: d.from,
  };
}

/** The creator's name, handle, emails and photo. Social accounts wait for the Meta connection, so only the example
    creator lists any. */
export async function getCreator(creatorId: string): Promise<CreatorSummary> {
  const c = await creatorFor(creatorId, true);
  if (!c) return EXAMPLE_CREATOR;
  return {
    id: c.slug,
    name: c.name,
    firstName: c.name.split(/\s+/)[0] || c.name,
    handle: c.handle ?? '',
    initials: initialsOf(c.name),
    email: c.email,
    payoutEmail: c.payoutEmail ?? '',
    payoutMethod: c.payoutMethod ?? 'paypal',
    photo: c.photoKey ?? '',
    status: c.status === 'inactive' ? 'active' : c.status,
    accounts: c.slug === STANDIN.creatorId ? EXAMPLE_CREATOR.accounts : [],
  };
}

/** Earned, the 30 days to yesterday: commission (final and settling) plus the retainer for the month most of
    those days fall in. */
export async function getCreatorEarningsSummary(creatorId: string): Promise<CreatorEarningsSummary> {
  const c = await creatorFor(creatorId, true);
  if (!c) return EXAMPLE_SUMMARY;
  const [w, ret] = await Promise.all([creatorWindowFigures(c.id), retainerOf(c.id)]);
  const t = creatorTallyOf(w);
  return {
    total: dollars(t.commission + ret.cents),
    commission: dollars(t.commission),
    retainer: dollars(ret.cents),
    retainerMonth: MONTHS_LONG[Number(ret.month.slice(5, 7)) - 1],
    settling: dollars(t.commissionSettling),
  };
}

/** Commission by placement over the 30 days to yesterday, across the creator's links, with the rate their live
    campaign pays today (the rate the figures were earned at when they have no live campaign). */
export async function listCreatorPlacementEarnings(creatorId: string): Promise<CreatorPlacementEarning[]> {
  const c = await mustCreator(creatorId);
  const [d, w, ens, book, chosen] = await Promise.all([
    creatorMoneyDay(),
    creatorWindowFigures(c.id),
    creatorEnrolments(c.id),
    creatorRuleBook(c.id),
    db()
      .select({ placement: creatorPlacements.placement })
      .from(creatorPlacements)
      .where(eq(creatorPlacements.creatorId, c.id)),
  ]);
  const live = ens.filter((e) => e.phase === 'live');
  const used = new Set<PlacementKind>([...chosen.map((p) => p.placement), ...w.byPlacement.keys()]);
  const rows: CreatorPlacementEarning[] = CREATOR_PLACE_ORDER.filter((p) => used.has(p)).map((placement) => {
    const f = w.byPlacement.get(placement) ?? { base: 0, commission: 0, clicks: 0, settling: 0 };
    const liveRates = [...new Set(live.map((e) => creatorPercentRates(book, c.id, e, d.today)[placement]))];
    const rate =
      liveRates.length === 1
        ? liveRates[0]
        : f.base > 0
          ? Math.round((f.commission / f.base) * 1000) / 10
          : (liveRates[0] ?? 0);
    return { placement, clicks: f.clicks, rate, commission: dollars(f.commission), settling: dollars(f.settling) };
  });
  // what Amazon hasn't put on one link yet gets its own row, so the rows add up to the figures above them
  const h = [...w.hidden.values()].reduce(addCreatorTally, emptyCreatorTally());
  if (h.clicks || h.sales) {
    rows.push({
      placement: null,
      clicks: h.clicks,
      rate: h.sales > 0 ? Math.round((h.commission / h.sales) * 1000) / 10 : null,
      commission: dollars(h.commission),
      settling: dollars(h.commissionSettling),
    });
  }
  return rows;
}

/** One campaign's links on the Links page. `waiting` says why a live campaign has none yet; a masked link has
    fewer than 10 clicks, so Amazon shows it as zero. */
export interface CreatorLinkGroupView extends CreatorLinkGroup {
  links: (CreatorLinkGroup['links'][number] & { masked?: boolean })[];
  waiting?: string;
}

/** The creator's tracking links, one group per campaign: live campaigns' live links first, then ended campaigns. */
export async function listCreatorLinkGroups(creatorId: string): Promise<CreatorLinkGroupView[]> {
  const c = await creatorFor(creatorId, true);
  if (!c) return EXAMPLE_GROUPS;
  const [d, ens, links, w, book, [placed]] = await Promise.all([
    creatorMoneyDay(),
    creatorEnrolments(c.id),
    creatorLinks(c.id),
    creatorWindowFigures(c.id),
    creatorRuleBook(c.id),
    db()
      .select({ placement: creatorPlacements.placement })
      .from(creatorPlacements)
      .where(eq(creatorPlacements.creatorId, c.id))
      .limit(1),
  ]);
  const live: CreatorLinkGroupView[] = [];
  const ended: CreatorLinkGroupView[] = [];
  for (const e of ens) {
    if (e.phase !== 'live' && e.phase !== 'ended') continue;
    const isEnded = e.phase === 'ended';
    const mine = links.filter((l) => l.campaignId === e.campaignId);
    // live: the links that still work; ended: the last link each placement had
    const shown = isEnded ? [...new Map(mine.map((l) => [l.placement, l])).values()] : mine.filter((l) => !l.endedAt);
    if (isEnded && !shown.length) continue;
    const rates = creatorPercentRates(book, c.id, e, creatorRateDay(e, d.today));
    const group: CreatorLinkGroupView = {
      campaignId: e.key,
      campaign: e.name,
      brand: e.brand,
      endsOn: e.endsOn ? shortDate(e.endsOn) : '',
      ended: isEnded,
      links: shown
        .sort((a, b) => CREATOR_PLACE_ORDER.indexOf(a.placement) - CREATOR_PLACE_ORDER.indexOf(b.placement))
        .map((l) => {
          const t = w.perLink.get(l.id);
          return {
            placement: l.placement,
            clicks: t?.clicks ?? 0,
            rate: rates[l.placement],
            url: l.url,
            masked: !isEnded && !!t?.masked,
          };
        }),
    };
    if (!isEnded && !shown.length) {
      // the real reason, so nobody waits for links that can't come until they, AIC or the brand do something
      group.waiting = !placed
        ? 'Choose where you share your links on your Profile, under Placements. Your links are made as soon as you do.'
        : !e.amazonReady
          ? 'Waiting for ' + e.brand + ' to connect Amazon Ads. Your links show here as soon as it does.'
          : !e.hasProduct
            ? 'The AIC team is still adding this campaign’s product. Your links show here once it’s in.'
            : 'Your links are being made, usually within a few minutes. If they aren’t here by tomorrow, tell the AIC team.';
    }
    (isEnded ? ended : live).push(group);
  }
  return [...live, ...ended.reverse()];
}

/** Campaign invites waiting for the creator, newest first, with the rates offered to them. Their links are made
    when they accept, so `links` is empty until then. */
export async function listCreatorInvites(creatorId: string): Promise<CampaignInvite[]> {
  const c = await mustCreator(creatorId);
  const ens = (await creatorEnrolments(c.id)).filter((e) => e.phase === 'invited');
  const out: CampaignInvite[] = [];
  for (const e of [...ens].reverse()) {
    out.push({
      brand: e.brand,
      campaign: e.name,
      campaignId: e.key,
      product: productPhoto(e.productImageKey, e.campaignId),
      productAlt: e.productName,
      forName: c.name,
      forHandle: c.handle ?? '',
      rates: await creatorCampaignRates(c.id, e.campaignId),
      links: { manychat: '', 'link-in-bio': '', 'facebook-bio-button': '', 'manychat-growth': '' },
    });
  }
  return out;
}

/** One of the signed-in creator's open campaign invites, by its campaign's address on their screens. */
export async function getCampaignInvite(campaignId: string): Promise<CampaignInvite> {
  const v = await getViewer();
  if (!v?.creatorId) notFound();
  const e = await creatorEnrolment(v.creatorId, campaignId);
  const inv = e && (await listCreatorInvites(v.creatorId)).find((i) => i.campaignId === e.key);
  if (!inv) notFound();
  return inv;
}

/* ---- Statements ---- */

type StatementRow = typeof statements.$inferSelect & { brand: string };

const PAID_DAYS_AFTER_LOCK = 5;

async function statementRows(creatorId: string, id?: string): Promise<StatementRow[]> {
  const rows = await db()
    .select({ s: statements, brand: brands.name })
    .from(statements)
    .innerJoin(brands, eq(brands.id, statements.brandId))
    .where(and(eq(statements.creatorId, creatorId), id ? eq(statements.id, id) : undefined))
    .orderBy(desc(statements.month), asc(brands.name));
  return rows.map((r) => ({ ...r.s, brand: r.brand }));
}

/** The statements the next payout pays: the creator's approved or locked, unpaid statements of the oldest month. */
function nextPaid(rows: StatementRow[]): StatementRow[] {
  const due = rows.filter((s) => (s.status === 'approved' || s.status === 'locked') && !s.paidOn);
  if (!due.length) return [];
  const oldest = due.reduce((m, s) => (s.month < m ? s.month : m), due[0].month);
  return due.filter((s) => s.month === oldest);
}

function expectedOn(rows: StatementRow[], d: CreatorMoneyDay): { day: string; locked: boolean; lockAfter: string } {
  const locked = rows.every((s) => s.status === 'locked');
  const win = monthWindow(rows[0].month.slice(0, 7), d.today, d.settings.lockAfterDays);
  const lockDay = locked
    ? rows.reduce((m, s) => {
        const day = s.lockedAt ? s.lockedAt.toISOString().slice(0, 10) : win.lockAfter;
        return day > m ? day : m;
      }, '')
    : win.lockAfter;
  return { day: addDays(lockDay, PAID_DAYS_AFTER_LOCK), locked, lockAfter: win.lockAfter };
}

async function statementDocs(c: CreatorRecord, rows: StatementRow[]): Promise<StatementDoc[]> {
  if (!rows.length) return [];
  const ids = rows.map((s) => s.id);
  const [d, lines, adj, ens] = await Promise.all([
    creatorMoneyDay(),
    db()
      .select()
      .from(statementLines)
      .where(inArray(statementLines.statementId, ids))
      .orderBy(asc(statementLines.rateBps)),
    db().select().from(adjustments).where(inArray(adjustments.statementId, ids)).orderBy(asc(adjustments.createdAt)),
    creatorEnrolments(c.id),
  ]);
  const next = new Set(nextPaid(await statementRows(c.id)).map((s) => s.id));
  const nextDay = next.size
    ? expectedOn(
        rows.filter((s) => next.has(s.id)),
        d,
      ).day
    : null;
  return rows.map((s) => {
    const m = parseMonth(s.month);
    const win = monthWindow(m.key, d.today, d.settings.lockAfterDays);
    const camps = ens
      .filter(
        (e) =>
          e.brandId === s.brandId &&
          (e.status === 'active' || e.status === 'removed') &&
          e.startsOn <= m.last &&
          (e.endsOn === null || e.endsOn >= m.first),
      )
      .map((e) => e.name);
    const frozen = s.status === 'locked' || s.status === 'paid';
    const settlingCents = Number(s.settlingSalesCents);
    return {
      id: s.id,
      creatorId: c.slug,
      month: m.key,
      creatorName: c.name,
      handle: c.handle ?? '',
      brand: s.brand,
      campaign: camps.join(', ') || 'All campaigns',
      status: frozen ? 'locked' : 'settling',
      inReview: s.status === 'final' || s.status === 'approved',
      lockAfter: dayLabel(win.lockAfter),
      approvedOn: s.approvedAt ? shortDate(s.approvedAt) : undefined,
      lockedOn: s.lockedAt ? shortDate(s.lockedAt) : undefined,
      paidOn: s.status === 'paid' && s.paidOn ? shortDate(s.paidOn) : undefined,
      // shown as its name: PayPal, Bank transfer or Wise
      payoutMethod:
        s.status === 'paid' && s.payoutMethod
          ? (PAYOUT_NAME[s.payoutMethod] as StatementDoc['payoutMethod'])
          : undefined,
      payoutRef: s.status === 'paid' ? (s.payoutRef ?? undefined) : undefined,
      expectedPayout: next.has(s.id) && nextDay ? dayLabel(nextDay) : undefined,
      basis: {
        period: MONTHS_LONG[Number(m.key.slice(5, 7)) - 1] + ' 1 to ' + Number(m.last.slice(8, 10)),
        finalThrough: s.status === 'open' && s.finalThrough ? shortDate(s.finalThrough) : undefined,
        finalSales: dollars(Number(s.salesBaseCents) - settlingCents),
        settlingSales: dollars(settlingCents),
        notes: lines.some((l) => l.statementId === s.id && !l.placement) ? [HIDDEN_LINKS_NOTE] : [],
      },
      lines: lines
        .filter((l) => l.statementId === s.id)
        .sort((a, b) => lineOrder(a.placement) - lineOrder(b.placement))
        .map((l) => ({
          placement: l.placement,
          rate: l.rateBps / 100,
          base: dollars(Number(l.baseCents)),
          amount: dollars(Number(l.amountCents)),
        })),
      retainer: Number(s.retainerCents) > 0 ? dollars(Number(s.retainerCents)) : undefined,
      adjustments: adj
        .filter((a) => a.statementId === s.id)
        .map((a) => ({
          label: (a.kind === 'refund' ? 'Refund adjustment' : 'Adjustment') + ', ' + a.note,
          amount: dollars(Number(a.amountCents)),
        })),
      total: dollars(Number(s.totalCents)),
    };
  });
}

/** The creator's monthly statements (one per brand and month), newest first: lines by placement and rate,
    retainer, adjustments, total, status and the payout once paid. */
export async function listCreatorStatementDocs(creatorId: string): Promise<StatementDoc[]> {
  const c = await creatorFor(creatorId, true);
  if (!c) return EXAMPLE_STATEMENTS;
  return statementDocs(c, await statementRows(c.id));
}

/** One statement by its id, for its creator or an admin. */
export async function getStatementDoc(statementId: string): Promise<StatementDoc> {
  if (!isUuid(statementId)) notFound();
  const v = await getViewer();
  if (!v) throw new ActionError('Your session has ended. Sign in again.', 'unauthenticated');
  const [s] = await db()
    .select({ creatorId: statements.creatorId })
    .from(statements)
    .where(eq(statements.id, statementId))
    .limit(1);
  if (!s) notFound();
  assertCreator(v, s.creatorId);
  const c = await mustCreator(s.creatorId);
  const [doc] = await statementDocs(c, await statementRows(c.id, statementId));
  if (!doc) notFound();
  return doc;
}

/** What the admin sees at the top of a creator: clicks and final sales over the 30 days to yesterday, and what
    they earned in the month most of those days fall in (its statements, or worked out the same way until they
    exist). */
export async function getCreatorStats(
  creatorId: string,
): Promise<{ clicks: number; finalSales: number; earnedMonth: string; earned: number }> {
  const c = await mustCreator(creatorId);
  const [d, w, ret, links] = await Promise.all([
    creatorMoneyDay(),
    creatorWindowFigures(c.id),
    retainerOf(c.id),
    creatorLinks(c.id),
  ]);
  const t = creatorTallyOf(w);
  const month = parseMonth(ret.month);
  const saved = await db()
    .select({ total: statements.totalCents })
    .from(statements)
    .where(and(eq(statements.creatorId, c.id), eq(statements.month, month.first)));
  let earned: number;
  if (saved.length) earned = saved.reduce((s, r) => s + Number(r.total), 0);
  else {
    const priced = await priceCreatorLinks(c.id, links, month.first, month.last < d.to ? month.last : d.to);
    earned = creatorTallyOf(priced).commission + ret.cents;
  }
  return {
    clicks: t.clicks,
    finalSales: dollars(t.sales - t.salesSettling),
    earnedMonth: MONTHS_LONG[Number(ret.month.slice(5, 7)) - 1],
    earned: dollars(earned),
  };
}

/** The creator's next payout: their oldest approved or locked statements not yet paid. AIC pays outside the
    platform, a few days after a statement locks; until it locks the amount can still change. Null when nothing is
    waiting to be paid. */
export async function getNextPayout(creatorId: string): Promise<NextPayout | null> {
  const c = await mustCreator(creatorId);
  const rows = nextPaid(await statementRows(c.id));
  if (!rows.length) return null;
  const d = await creatorMoneyDay();
  const when = expectedOn(rows, d);
  const method = c.payoutMethod
    ? PAYOUT_NAME[c.payoutMethod] + (c.payoutMethod !== 'bank' && c.payoutEmail ? ', ' + c.payoutEmail : '')
    : 'the payout details on your profile';
  const lockedOn = rows.reduce((m, s) => (s.lockedAt && (!m || s.lockedAt > m) ? s.lockedAt : m), null as Date | null);
  return {
    amount: dollars(rows.reduce((s, r) => s + Number(r.totalCents), 0)),
    expectedOn: dayLabel(when.day),
    method,
    statementId: rows[0].id,
    month: rows[0].month.slice(0, 7),
    status: when.locked ? 'scheduled' : 'settling',
    note: when.locked
      ? 'Locked ' + (lockedOn ? shortDate(lockedOn) : '') + ', so this amount is final.'
      : 'Approved, and can still change until it locks after ' + dayLabel(when.lockAfter) + '.',
  };
}

/* ==== The example creator: what the public Home shows (fixed figures, nobody's real record) ==== */

const EXAMPLE_EARNINGS: EarningsSeries & { start: string } = {
  commission: COMMISSION,
  commissionProjected: COMMISSION_P,
  finalDays: FINAL_DAYS,
  start: '2026-11-03',
};

const EXAMPLE_CREATOR: CreatorSummary = {
  id: STANDIN.creatorId,
  name: 'Imani Brooks',
  firstName: 'Imani',
  handle: 'imanimakes',
  initials: 'IB',
  email: 'imani@mail.example',
  payoutEmail: 'imanibrooks.pay@mail.example',
  photo: 'creators/creator-gimbal-grey-square.jpg',
  status: 'active',
  accounts: [
    { platform: 'Instagram', handle: '@imanimakes', followers: '48.2K' },
    { platform: 'Facebook', handle: '@imanimakes', followers: '12.6K' },
  ],
};

const EXAMPLE_SUMMARY: CreatorEarningsSummary = {
  total: 1284.5,
  commission: 784.5,
  retainer: 500,
  retainerMonth: 'November',
  settling: 212.3,
};

const WG = 'https://www.amazon.com/dp/B0D7K2QW4L?maas=maas_adg_api_588124019_static_9_';
const SS = 'https://www.amazon.com/dp/B0CZ6LM4PE?maas=maas_adg_api_586230571_static_7_';
const TAIL = '&ref_=aa_maas&tag=maas';

const EXAMPLE_GROUPS: CreatorLinkGroupView[] = [
  {
    campaignId: 'winter-glow',
    campaign: 'Winter glow',
    brand: 'Haverly Skin',
    endsOn: 'Dec 31',
    ended: false,
    links: [
      { placement: 'manychat', clicks: 1104, rate: 12, url: WG + '129' + TAIL },
      { placement: 'link-in-bio', clicks: 812, rate: 10, url: WG + '131' + TAIL },
      { placement: 'facebook-bio-button', clicks: 494, rate: 8, url: WG + '133' + TAIL },
    ],
  },
  {
    campaignId: 'summer-shine',
    campaign: 'Summer shine',
    brand: 'Juniper Row Hair',
    endsOn: 'Sep 27',
    ended: true,
    links: [
      { placement: 'manychat', clicks: 0, rate: 12, url: SS + '175' + TAIL },
      { placement: 'link-in-bio', clicks: 0, rate: 10, url: SS + '177' + TAIL },
      { placement: 'facebook-bio-button', clicks: 0, rate: 8, url: SS + '179' + TAIL },
    ],
  },
];

const EXAMPLE_WHO = { creatorId: STANDIN.creatorId, creatorName: 'Imani Brooks', handle: 'imanimakes' };

const EXAMPLE_STATEMENTS: StatementDoc[] = [
  {
    id: STANDIN.creatorId + '-2026-11',
    month: '2026-11',
    ...EXAMPLE_WHO,
    brand: 'Haverly Skin',
    campaign: 'Winter glow',
    status: 'settling',
    lockAfter: 'Dec 14',
    expectedPayout: 'Dec 19',
    basis: {
      period: 'November 1 to 30',
      finalThrough: 'Nov 18',
      finalSales: 5668.41,
      settlingSales: 1107.42,
      notes: [
        'Haverly Skin sees $5,495.16 of final sales for you over the last 30 days (Nov 3 to Dec 2). This statement adds Nov 1 to 2 ($173.25 final) and leaves out Dec 1 to 2, which go on December’s statement.',
        'Home shows commission for the last 30 days ($784.50, Nov 3 to Dec 2). This statement covers the calendar month, so its commission is $706.80.',
      ],
    },
    lines: [
      { placement: 'manychat', rate: 12, base: 3000.83, amount: 360.1 },
      { placement: 'link-in-bio', rate: 10, base: 2235, amount: 223.5 },
      { placement: 'facebook-bio-button', rate: 8, base: 1540, amount: 123.2 },
    ],
    retainer: 500,
    adjustments: [],
    total: 1206.8,
  },
  {
    id: STANDIN.creatorId + '-2026-10',
    month: '2026-10',
    ...EXAMPLE_WHO,
    brand: 'Haverly Skin',
    campaign: 'Winter glow',
    status: 'locked',
    approvedOn: 'Nov 16',
    lockedOn: 'Nov 18',
    paidOn: 'Nov 20',
    payoutMethod: 'PayPal',
    payoutRef: 'AIC-PAY-2611-P',
    basis: { period: 'October 1 to 31', finalSales: 6793.58, settlingSales: 0, notes: [] },
    lines: [
      { placement: 'manychat', rate: 12, base: 2938.33, amount: 352.6 },
      { placement: 'link-in-bio', rate: 10, base: 2389, amount: 238.9 },
      { placement: 'facebook-bio-button', rate: 8, base: 1466.25, amount: 117.3 },
    ],
    retainer: 500,
    adjustments: [{ label: 'Refund adjustment, Haverly Skin orders', amount: -22.4 }],
    total: 1186.4,
  },
];

/** Home's example creator: fixed figures for the public page, whoever is signed in (never a real creator's data). */
export async function getShowcaseCreator(): Promise<{
  me: CreatorSummary;
  groups: CreatorLinkGroupView[];
  docs: StatementDoc[];
  earn: CreatorEarningsSummary;
}> {
  return { me: EXAMPLE_CREATOR, groups: EXAMPLE_GROUPS, docs: EXAMPLE_STATEMENTS, earn: EXAMPLE_SUMMARY };
}
