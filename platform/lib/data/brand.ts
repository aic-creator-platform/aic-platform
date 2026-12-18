import 'server-only';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { z } from 'zod';
import { apiKeys, brands } from '@/db/schema';
import { db } from '@/lib/server/db';
import { PLACEMENT_NAME, ago, cents, productPhoto, shortDate } from '@/lib/server/display';
import { findBrand } from '@/lib/server/team';
import { findInvite } from '@/lib/server/invites';
import { activeBrandId, assertBrand, canSeeBrand, getViewer, requireActor, type Viewer } from '@/lib/server/viewer';
/* AIC Creator Platform: queries behind the brand screens (and the admin's view of one brand).
   Every function resolves the viewer first: a brand user only ever reads their own brand (assertBrand), an admin
   any brand. Figures come from link_daily_metrics (per link and placement) and all_daily_metrics (totals by brand,
   campaign or creator, which also count what Amazon reports only as a campaign or creator total); a day is final
   once day + 14 < today (UTC), the rest is still settling. Money is cents in the database and dollars in the display shapes. */
import {
  CLICKS,
  SALES,
  SALES_P,
  FINAL_DAYS,
  OVERVIEW_SERIES,
  OVERVIEW_PLACES,
  OVERVIEW_CREATORS,
  OVERVIEW_LAST_WEEK,
  OVERVIEW_AOV,
} from './standins';
import { dayNames } from '@/lib/format';
import { getFormWeeks } from './public';
import { ROUTES, STANDIN } from '@/lib/routes';
import { PLACE_KEYS } from '@/lib/overview';
import { PLACEMENT_ORDER } from '@/lib/placements';
import type {
  ApiKey,
  BrandInvite,
  BrandOverviewData,
  BrandSummary,
  CampaignDetail,
  OverviewCreator,
  OverviewPlacement,
  PlaceKey,
  PlacementKind,
  SearchIndex,
  SearchItem,
  TableData,
} from '@/lib/types';

/** a campaign's uuid (the campaign screens' tabs take it; the hash views use the campaign's name slug) */
export type CampaignId = string;

/** A campaign's detail head, with its uuid and status for the screens that act on it. */
export type BrandCampaignDetail = CampaignDetail & { campaignId: string; status: string };

/* ---- scope ---- */

interface BrandRow {
  id: string;
  slug: string;
  name: string;
  initials: string;
  marketplace: string;
  accountType: 'seller' | 'vendor' | null;
}

/** The brand a screen asked for (id or slug), once the viewer may see it. Missing brands are a 404. */
const brandFor = cache(async (ref: string): Promise<{ v: Viewer; b: BrandRow }> => {
  const v = await requireActor('admin', 'brand');
  const found = await findBrand(ref);
  if (!found) notFound();
  assertBrand(v, found.id);
  const [b] = await db()
    .select({
      id: brands.id,
      slug: brands.slug,
      name: brands.name,
      initials: brands.initials,
      marketplace: brands.marketplace,
      accountType: brands.accountType,
    })
    .from(brands)
    .where(eq(brands.id, found.id))
    .limit(1);
  return { v, b };
});

/** The brand the brand screens show for this viewer (their own, or the one an admin opened), or null. */
export async function viewerBrandId(): Promise<string | null> {
  const v = await requireActor('admin', 'brand');
  return activeBrandId(v);
}

/* ---- dates (UTC calendar days, as YYYY-MM-DD) ---- */

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const todayIso = () => iso(new Date());
const addDays = (day: string, n: number) => iso(new Date(Date.parse(day + 'T00:00:00Z') + n * DAY));
/** the last day whose 14-day window has closed: day + 14 < today */
const finalCutoff = (today = todayIso()) => addDays(today, -15);
/** the Monday on or before a day */
const mondayOf = (day: string) => {
  const d = new Date(day + 'T00:00:00Z');
  return addDays(day, -((d.getUTCDay() + 6) % 7));
};

/** The 30 days the brand screens report on (yesterday and the 29 before it) and how many of them are final. */
export async function getBrandPeriod(): Promise<{ days: string[]; finalDays: number }> {
  const today = todayIso();
  const days = Array.from({ length: 30 }, (_x, i) => addDays(today, i - 30));
  const cut = finalCutoff(today);
  return { days: days.map((d) => shortDate(d)), finalDays: days.filter((d) => d <= cut).length };
}

/* ---- display helpers ---- */

const PLACES: PlacementKind[] = PLACEMENT_ORDER;
const PLACE_KEY: Record<PlacementKind, PlaceKey> = {
  manychat: 'mc',
  'manychat-growth': 'mcg',
  'link-in-bio': 'lib',
  'facebook-bio-button': 'fb',
};
const KIND_OF: Record<PlaceKey, PlacementKind> = {
  mc: 'manychat',
  mcg: 'manychat-growth',
  lib: 'link-in-bio',
  fb: 'facebook-bio-button',
};
const n = (v: unknown) => Number(v ?? 0) || 0;
const int = (v: number) => Math.round(v).toLocaleString('en-US');
const dollars = (c: number) => Math.round(c) / 100;
const perClick = (salesCents: number, clicks: number) => cents(clicks ? Math.round(salesCents / clicks) : 0);
const placeList = (ps: Set<PlacementKind>) =>
  ps.size === 3
    ? 'all three'
    : PLACES.filter((p) => ps.has(p))
        .map((p) => PLACEMENT_NAME[p])
        .join(', ');
const shownUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '');
const handleOf = (h: string | null, slug: string) => (h ? h.replace(/^@/, '') : slug);
/** "Dec 31", or "Not set" for an open-ended campaign */
const endLabel = (d: string | null) => (d ? shortDate(d) : 'Not set');

/** a creator's square portrait under /images/creators when they have one; '' otherwise (the screen shows their
    initials: a real creator never wears a stock face) */
function portrait(photoKey: string | null): string {
  return photoKey && /^[\w.-]+\.(webp|jpe?g|png)$/i.test(photoKey) ? photoKey : '';
}

/** six weekly pills from seven weeks of sales (oldest first): up, level or down on the week before, by daily
    average, so the current part-week compares fairly */
function formOf(weeks: number[], daysIn: number[]): number[] {
  const out: number[] = [];
  for (let k = 1; k < weeks.length; k++) {
    const now = weeks[k] / Math.max(1, daysIn[k]);
    const before = weeks[k - 1] / Math.max(1, daysIn[k - 1]);
    if (!now && !before) out.push(0);
    else if (now > before * 1.1) out.push(1);
    else if (now < before * 0.9) out.push(-1);
    else out.push(0);
  }
  return out;
}
const formText = (vals: number[]) => '[' + vals.join(', ') + ']';

/** the seven Mondays the Form column compares (the first only as the base), and the days of each so far */
function formWeekStarts(today = todayIso()) {
  const last = addDays(today, -1);
  const latest = mondayOf(last);
  const starts = Array.from({ length: 7 }, (_x, k) => addDays(latest, (k - 6) * 7));
  const daysIn = starts.map((s) => Math.min(7, Math.round((Date.parse(last) - Date.parse(s)) / DAY) + 1));
  return { starts, daysIn, from: starts[0], last };
}

/* ---- per-link figures ---- */

interface LinkFig {
  id: string;
  campaignId: string;
  campaign: string;
  creatorId: string;
  creator: string;
  handle: string;
  slug: string;
  photoKey: string | null;
  placement: PlacementKind;
  url: string;
  clicks: number;
  finClicks: number;
  setClicks: number;
  purchases: number;
  fin: number;
  settling: number;
  weeks: number[];
}

/** Every link of a brand (or one campaign) with its figures: lifetime by default, or from `from`; and its sales in
    each of the seven Form weeks. */
async function linkFigures(brandId: string, opts: { campaignId?: string; from?: string } = {}): Promise<LinkFig[]> {
  const today = todayIso();
  const cut = finalCutoff(today);
  const w = formWeekStarts(today);
  const from = opts.from ?? '1970-01-01';
  const rows = (await db().execute(sql`
    select l.id, l.campaign_id, c.name as campaign, l.creator_id, cr.name as creator, cr.handle, cr.slug,
      cr.photo_key, l.placement, l.url,
      coalesce(sum(m.clicks) filter (where m.day >= ${from}::date), 0)::int as clicks,
      coalesce(sum(m.clicks) filter (where m.day >= ${from}::date and m.day <= ${cut}::date), 0)::int as fin_clicks,
      coalesce(sum(m.clicks) filter (where m.day > ${cut}::date), 0)::int as set_clicks,
      coalesce(sum(m.purchases) filter (where m.day >= ${from}::date), 0)::int as purchases,
      coalesce(sum(m.sales_cents) filter (where m.day >= ${from}::date and m.day <= ${cut}::date), 0)::float8 as fin,
      coalesce(sum(m.sales_cents) filter (where m.day > ${cut}::date), 0)::float8 as settling,
      array(select coalesce(sum(x.sales_cents), 0)::float8 from generate_series(0, 6) g
        left join link_daily_metrics x on x.link_id = l.id
          and x.day >= ${w.from}::date + g * 7 and x.day < ${w.from}::date + g * 7 + 7 and x.day <= ${w.last}::date
        group by g order by g) as weeks
    from tracking_links l
    join campaigns c on c.id = l.campaign_id
    join creators cr on cr.id = l.creator_id
    left join link_daily_metrics m on m.link_id = l.id and m.day < ${today}::date
    where l.brand_id = ${brandId} ${opts.campaignId ? sql`and l.campaign_id = ${opts.campaignId}` : sql``}
    group by l.id, c.name, cr.name, cr.handle, cr.slug, cr.photo_key
    order by cr.name, c.name, l.placement`)) as unknown as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    campaignId: String(r.campaign_id),
    campaign: String(r.campaign),
    creatorId: String(r.creator_id),
    creator: String(r.creator),
    handle: handleOf(r.handle as string | null, String(r.slug)),
    slug: String(r.slug),
    photoKey: (r.photo_key as string | null) ?? null,
    placement: r.placement as PlacementKind,
    url: String(r.url),
    clicks: n(r.clicks),
    finClicks: n(r.fin_clicks),
    setClicks: n(r.set_clicks),
    purchases: n(r.purchases),
    fin: n(r.fin),
    settling: n(r.settling),
    weeks: ((r.weeks as unknown[]) ?? []).map(n),
  }));
}

/** links grouped by a key, figures summed */
function groupLinks(links: LinkFig[], key: (l: LinkFig) => string) {
  const out = new Map<
    string,
    { first: LinkFig; links: LinkFig[]; places: Set<PlacementKind>; campaigns: Set<string> }
  >();
  for (const l of links) {
    const k = key(l);
    const g = out.get(k) ?? { first: l, links: [], places: new Set(), campaigns: new Set() };
    g.links.push(l);
    g.places.add(l.placement);
    g.campaigns.add(l.campaign);
    out.set(k, g);
  }
  return [...out.values()].map((g) => {
    const s = (f: (l: LinkFig) => number) => g.links.reduce((a, l) => a + f(l), 0);
    return {
      ...g,
      clicks: s((l) => l.clicks),
      finClicks: s((l) => l.finClicks),
      setClicks: s((l) => l.setClicks),
      purchases: s((l) => l.purchases),
      fin: s((l) => l.fin),
      settling: s((l) => l.settling),
      weeks: Array.from({ length: 7 }, (_x, k) => s((l) => l.weeks[k] ?? 0)),
    };
  });
}

/** What Amazon reports for a campaign or creator beyond its links' figures (links under 10 lifetime clicks are
    hidden per link but counted in those totals), per campaign and creator (null: the campaign only), with the same
    figures as a link: lifetime by default, or from `from`. */
interface UnsplitFig {
  campaignId: string;
  creatorId: string | null;
  clicks: number;
  finClicks: number;
  setClicks: number;
  purchases: number;
  fin: number;
  settling: number;
  weeks: number[];
}

async function unsplitFigures(
  brandId: string,
  opts: { campaignId?: string; from?: string } = {},
): Promise<UnsplitFig[]> {
  const today = todayIso();
  const cut = finalCutoff(today);
  const w = formWeekStarts(today);
  const rows = (await db().execute(sql`
    select u.campaign_id, u.creator_id, to_char(u.day, 'YYYY-MM-DD') as day, sum(u.clicks)::int as clicks,
      sum(u.purchases)::int as purchases, sum(u.sales_cents)::float8 as sales
    from unsplit_daily_metrics u
    where u.brand_id = ${brandId} and u.day < ${today}::date
      ${opts.campaignId ? sql`and u.campaign_id = ${opts.campaignId}` : sql``}
    group by u.campaign_id, u.creator_id, u.day`)) as unknown as Record<string, unknown>[];
  const from = opts.from ?? '1970-01-01';
  const out = new Map<string, UnsplitFig>();
  for (const r of rows) {
    const creatorId = (r.creator_id as string | null) ?? null;
    const k = String(r.campaign_id) + '|' + (creatorId ?? '');
    const f = out.get(k) ?? {
      campaignId: String(r.campaign_id),
      creatorId,
      clicks: 0,
      finClicks: 0,
      setClicks: 0,
      purchases: 0,
      fin: 0,
      settling: 0,
      weeks: new Array(7).fill(0),
    };
    out.set(k, f);
    const day = String(r.day);
    const clicks = n(r.clicks);
    const sales = n(r.sales);
    const wk = w.starts.findIndex((st, i) => day >= st && (i === 6 || day < w.starts[i + 1]));
    if (wk > -1 && day <= w.last) f.weeks[wk] += sales;
    if (day < from) continue;
    f.clicks += clicks;
    f.purchases += n(r.purchases);
    if (day <= cut) {
      f.finClicks += clicks;
      f.fin += sales;
    } else {
      f.setClicks += clicks;
      f.settling += sales;
    }
  }
  return [...out.values()];
}

/** adds the unsplit figures to grouped links, matched by `keyOf` (null: belongs to no group) */
function withUnsplit<G extends ReturnType<typeof groupLinks>[number]>(
  groups: G[],
  extra: UnsplitFig[],
  groupKey: (g: G) => string,
  keyOf: (u: UnsplitFig) => string | null,
): G[] {
  const by = new Map(groups.map((g) => [groupKey(g), g]));
  for (const u of extra) {
    const k = keyOf(u);
    const g = k === null ? undefined : by.get(k);
    if (!g) continue;
    g.clicks += u.clicks;
    g.finClicks += u.finClicks;
    g.setClicks += u.setClicks;
    g.purchases += u.purchases;
    g.fin += u.fin;
    g.settling += u.settling;
    g.weeks = g.weeks.map((x, i) => x + (u.weeks[i] ?? 0));
  }
  return groups;
}

/* ---- the brand ---- */

const ADS_STATE: Record<string, BrandSummary['amazonAds']> = {
  connected: 'connected',
  failed: 'failed',
  expired: 'failed',
  disconnected: 'not-connected',
};

/** The illustration Home and brand onboarding show: fixed stand-in figures, never a real brand's. */
export async function getShowcaseBrand(): Promise<BrandSummary> {
  return {
    id: 'haverly-skin',
    name: 'Haverly Skin',
    initials: 'HS',
    marketplace: 'amazon.com',
    amazonAds: 'connected',
    accountType: 'seller',
    marketplaceLabel: 'Amazon.com',
    lastSyncAgo: '4 min ago',
    creatorCount: 38,
    linkCount: 114,
  };
}

/** Callers not converted yet pass the stand-in slug for an illustration (Home): anyone who may not see that brand
    gets the showcase figures instead of an error. Every other reference is checked strictly. */
async function showcaseFor(ref: string): Promise<boolean> {
  if (ref !== STANDIN.brandId) return false;
  const v = await getViewer();
  if (!v || v.role === 'creator') return true;
  if (v.role === 'admin') return false;
  const b = await findBrand(ref);
  return !b || !canSeeBrand(v, b.id);
}

/** One brand (id or slug): name, sidebar initials, marketplace, Amazon Ads connection and counts. */
export async function getBrand(brandRef: string): Promise<BrandSummary> {
  if (await showcaseFor(brandRef)) return getShowcaseBrand();
  const { b } = await brandFor(brandRef);
  const [r] = (await db().execute(sql`
    select ac.status, ac.profile_name, ac.last_sync_at,
      exists (select 1 from invites i where i.brand_id = ${b.id} and i.kind = 'brand-user' and i.accepted_at is null
              and i.revoked_at is null and i.expires_at > now()) as invite_open,
      (select count(distinct cc.creator_id)::int from campaign_creators cc join campaigns c on c.id = cc.campaign_id
        where c.brand_id = ${b.id} and cc.status = 'active') as creators,
      (select count(*)::int from tracking_links t where t.brand_id = ${b.id} and t.ended_at is null) as links
    from (select 1) one left join amazon_connections ac on ac.brand_id = ${b.id}`)) as unknown as {
    status: string | null;
    profile_name: string | null;
    last_sync_at: Date | string | null;
    invite_open: boolean;
    creators: number;
    links: number;
  }[];
  const mk = b.marketplace;
  const lastSync = r?.last_sync_at ? new Date(r.last_sync_at) : null;
  return {
    id: b.id,
    name: b.name,
    initials: b.initials,
    marketplace: mk,
    amazonAds: r?.status ? (ADS_STATE[r.status] ?? 'not-connected') : r?.invite_open ? 'invite-sent' : 'not-connected',
    advertiserProfile: r?.profile_name ?? undefined,
    lastSyncAt: lastSync ? lastSync.toISOString() : undefined,
    accountType: b.accountType ?? 'seller',
    marketplaceLabel: mk.charAt(0).toUpperCase() + mk.slice(1),
    lastSyncAgo: ago(lastSync),
    creatorCount: n(r?.creators),
    linkCount: n(r?.links),
  };
}

/** The Amazon Ads connection as brand settings shows it. */
export interface AmazonConnectionView {
  brandId: string;
  status: 'connected' | 'failed' | 'expired' | 'disconnected' | 'none';
  /** connected, but no profile (or advertiser) chosen yet */
  needsProfile: boolean;
  profileName: string | null;
  countryCode: string | null;
  lastSyncAgo: string;
  lastGoodSyncAgo: string;
  lastError: string | null;
}

/** One brand's Amazon Ads connection (settings). */
export async function getAmazonConnection(brandRef: string): Promise<AmazonConnectionView> {
  const { b } = await brandFor(brandRef);
  const [r] = (await db().execute(sql`
    select status, profile_id, advertiser_id, profile_name, country_code, last_sync_at, last_good_sync_at, last_error
    from amazon_connections where brand_id = ${b.id}`)) as unknown as {
    status: AmazonConnectionView['status'];
    profile_id: string | null;
    advertiser_id: string | null;
    profile_name: string | null;
    country_code: string | null;
    last_sync_at: Date | string | null;
    last_good_sync_at: Date | string | null;
    last_error: string | null;
  }[];
  const at = (d: Date | string | null | undefined) => (d ? new Date(d) : null);
  const status = r?.status ?? 'none';
  return {
    brandId: b.id,
    status,
    needsProfile: (status === 'connected' || status === 'failed') && (!r?.profile_id || !r?.advertiser_id),
    profileName: r?.profile_name ?? null,
    countryCode: r?.country_code ?? null,
    lastSyncAgo: ago(at(r?.last_sync_at)),
    lastGoodSyncAgo: ago(at(r?.last_good_sync_at)),
    lastError: r?.last_error ?? null,
  };
}

async function keysWhere(brandId: string | null): Promise<ApiKey[]> {
  const rows = await db()
    .select({
      id: apiKeys.id,
      brandId: apiKeys.brandId,
      brand: brands.name,
      name: apiKeys.name,
      prefix: apiKeys.prefix,
      createdAt: apiKeys.createdAt,
      lastUsedAt: apiKeys.lastUsedAt,
    })
    .from(apiKeys)
    .innerJoin(brands, eq(brands.id, apiKeys.brandId))
    .where(brandId ? and(eq(apiKeys.brandId, brandId), isNull(apiKeys.revokedAt)) : isNull(apiKeys.revokedAt))
    .orderBy(brands.name, apiKeys.createdAt);
  return rows.map((k) => ({
    id: k.id,
    brandId: k.brandId,
    name: brandId ? k.name : k.brand + ', ' + k.name,
    prefix: k.prefix,
    createdOn: shortDate(k.createdAt),
    lastUsed: k.lastUsedAt ? ago(k.lastUsedAt) : undefined,
  }));
}

/** Every brand's live API keys (admins only). */
export async function listAllApiKeys(): Promise<ApiKey[]> {
  await requireActor('admin');
  return keysWhere(null);
}

/** One brand's live API keys, by id or slug: its own team, or an admin. */
export async function listApiKeys(brandRef: string): Promise<ApiKey[]> {
  const v = await requireActor('admin', 'brand');
  const b = await findBrand(brandRef);
  if (!b) return [];
  assertBrand(v, b.id);
  return keysWhere(b.id);
}

/* ---- the overview ---- */

type Metric = 'clicks' | 'dpv' | 'atc' | 'purchases' | 'units' | 'sales';
const METRICS: Metric[] = ['clicks', 'dpv', 'atc', 'purchases', 'units', 'sales'];

/** The overview illustration Home and brand onboarding show: fixed stand-in figures. */
export async function getShowcaseOverview(): Promise<BrandOverviewData> {
  const s = OVERVIEW_SERIES;
  return {
    brandId: 'haverly-skin',
    finalDays: FINAL_DAYS,
    days: dayNames(30),
    series: { clicks: CLICKS, dpv: s.dpv, atc: s.atc, purchases: s.purchases, units: s.units, sales: SALES },
    projected: { dpv: s.dpvP, atc: s.atcP, purchases: s.purchasesP, units: s.unitsP, sales: SALES_P },
    placements: OVERVIEW_PLACES,
    creators: OVERVIEW_CREATORS,
    lastWeek: OVERVIEW_LAST_WEEK,
    aov: OVERVIEW_AOV,
    imageBase: '/images/creators/',
    creatorHref: ROUTES.brandCreators + '#',
    csvName: 'haverly-skin-overview-',
    change30: { clicks: 12, dpv: 9, atc: 4, purchases: -2, units: 3, sales: 7 },
    creatorCount: 38,
    formWeeks: await getFormWeeks(),
  };
}

/** Overview: the last 30 days by day for each funnel metric (final, then settling with an estimate of where each
    settling day ends up), sales by placement, and the top creators with their weekly form. */
export async function getBrandOverview(brandRef: string, campaignSlug?: string): Promise<BrandOverviewData> {
  if (await showcaseFor(brandRef)) return getShowcaseOverview();
  const { b } = await brandFor(brandRef);
  // the campaign filter (?campaign=<slug>): one campaign's figures, or every campaign's
  const camps = (await db().execute(sql`
    select id, slug, name from campaigns where brand_id = ${b.id} and status <> 'archived' order by starts_on desc, name`)) as unknown as {
    id: string;
    slug: string;
    name: string;
  }[];
  const camp = campaignSlug ? (camps.find((c) => c.slug === campaignSlug) ?? null) : null;
  const inCamp = (col: SQL) => (camp ? sql`and ${col} = ${camp.id}` : sql``);
  const today = todayIso();
  const cut = finalCutoff(today);
  const fw = formWeekStarts(today);
  const days = Array.from({ length: 30 }, (_x, i) => addDays(today, i - 30));
  const prevDays = Array.from({ length: 30 }, (_x, i) => addDays(today, i - 60));
  const from = [prevDays[0], fw.from].sort()[0];
  const rankFrom = addDays(days[0], -7);
  const rankTo = addDays(days[29], -7);

  const [rows, people] = await Promise.all([
    db().execute(sql`
      select m.creator_id, m.placement, to_char(m.day, 'YYYY-MM-DD') as day,
        sum(m.clicks)::int as clicks, sum(m.detail_page_views)::int as dpv, sum(m.add_to_carts)::int as atc,
        sum(m.purchases)::int as purchases, sum(m.units_sold)::int as units, sum(m.sales_cents)::float8 as sales
      from all_daily_metrics m
      where m.brand_id = ${b.id} and m.day >= ${from}::date and m.day < ${today}::date ${inCamp(sql`m.campaign_id`)}
      group by m.creator_id, m.placement, m.day`) as unknown as Promise<Record<string, unknown>[]>,
    db().execute(sql`
      select cr.id, cr.name, cr.handle, cr.slug, cr.photo_key, cc.status
      from campaign_creators cc join campaigns c on c.id = cc.campaign_id join creators cr on cr.id = cc.creator_id
      where c.brand_id = ${b.id} ${inCamp(sql`c.id`)}`) as unknown as Promise<Record<string, unknown>[]>,
  ]);

  const idx = new Map(days.map((d, i) => [d, i]));
  const prevIdx = new Map(prevDays.map((d, i) => [d, i]));
  const finalDays = days.filter((d) => d <= cut).length;
  const zero = () => new Array(30).fill(0) as number[];
  const series = Object.fromEntries(METRICS.map((m) => [m, zero()])) as Record<Metric, number[]>;
  const prev = Object.fromEntries(METRICS.map((m) => [m, zero()])) as Record<Metric, number[]>;

  type Fig = { fin: number; rep: number; clk: number; setClk: number; rank: number; weeks: number[] };
  const blank = (): Fig => ({ fin: 0, rep: 0, clk: 0, setClk: 0, rank: 0, weeks: new Array(7).fill(0) });
  type PerPlace = Record<PlaceKey, Fig>;
  const blanks = (): PerPlace => ({ mc: blank(), mcg: blank(), lib: blank(), fb: blank() });
  const byPlace = new Map<string, Fig>(PLACE_KEYS.map((k) => [k, blank()]));
  const byCreator = new Map<string, PerPlace>();

  for (const r of rows) {
    const day = String(r.day);
    const v: Record<Metric, number> = {
      clicks: n(r.clicks),
      dpv: n(r.dpv),
      atc: n(r.atc),
      purchases: n(r.purchases),
      units: n(r.units),
      sales: n(r.sales),
    };
    const i = idx.get(day);
    const p = prevIdx.get(day);
    if (i !== undefined) METRICS.forEach((m) => (series[m][i] += v[m]));
    if (p !== undefined) METRICS.forEach((m) => (prev[m][p] += v[m]));
    // Amazon's campaign and creator totals beyond the links (links under 10 clicks): in the brand's figures only,
    // since they belong to no placement
    if (!r.placement) continue;
    const key = PLACE_KEY[r.placement as PlacementKind];
    const cid = String(r.creator_id);
    const c = byCreator.get(cid) ?? blanks();
    byCreator.set(cid, c);
    for (const f of [byPlace.get(key)!, c[key]]) {
      if (i !== undefined) {
        f.clk += v.clicks;
        if (day <= cut) f.fin += v.sales;
        else {
          f.rep += v.sales;
          f.setClk += v.clicks;
        }
      }
      if (day >= rankFrom && day <= rankTo) f.rank += v.sales;
      const w = fw.starts.findIndex((s, k) => day >= s && (k === 6 || day < fw.starts[k + 1]));
      if (w > -1 && day <= fw.last) f.weeks[w] += v.sales;
    }
  }

  /* the estimate for each settling day: its clicks at the final days' rate per click, never under what Amazon has
     reported so far */
  const finClicks = series.clicks.slice(0, finalDays).reduce((a, x) => a + x, 0);
  const projected = {} as BrandOverviewData['projected'];
  for (const m of ['dpv', 'atc', 'purchases', 'units', 'sales'] as const) {
    const rate = finClicks ? series[m].slice(0, finalDays).reduce((a, x) => a + x, 0) / finClicks : 0;
    projected[m] = series[m]
      .slice(finalDays)
      .map((rep, k) => Math.max(rep, Math.round(series.clicks[finalDays + k] * rate)));
  }
  const repSettling = series.sales.slice(finalDays).reduce((a, x) => a + x, 0);
  const projSettling = projected.sales.reduce((a, x) => a + x, 0);
  const setClicks = series.clicks.slice(finalDays).reduce((a, x) => a + x, 0);
  /* a placement's or creator's share of the uplift follows its share of the settling clicks */
  const projOf = (f: Fig) => f.rep + (setClicks ? ((projSettling - repSettling) * f.setClk) / setClicks : 0);

  // the growth link shows once a brand has one, so a brand without it isn't shown an empty row
  const hasGrowth = byPlace.get('mcg')!.clk > 0 || byPlace.get('mcg')!.rank > 0 || byPlace.get('mcg')!.fin > 0;
  const placements: OverviewPlacement[] = PLACE_KEYS.filter((id) => id !== 'mcg' || hasGrowth).map((id) => {
    const f = byPlace.get(id)!;
    return {
      id,
      name: PLACEMENT_NAME[KIND_OF[id]],
      clicks: f.clk,
      fin: dollars(f.fin),
      rep: dollars(f.rep),
      proj: dollars(projOf(f)),
    };
  });

  const info = new Map(people.map((p) => [String(p.id), p]));
  const each = (c: PerPlace, f: (x: Fig) => number) => PLACE_KEYS.reduce((a, k) => a + f(c[k]), 0);
  const total = (c: PerPlace, k: 'fin' | 'rank') => each(c, (x) => x[k] + (k === 'fin' ? x.rep : 0));
  const top = [...byCreator.entries()]
    .filter(([id, c]) => info.has(id) && (total(c, 'fin') > 0 || each(c, (x) => x.clk) > 0))
    .sort((a, b2) => total(b2[1], 'fin') - total(a[1], 'fin'))
    .slice(0, 8);
  const creators: OverviewCreator[] = top.map(([id, c]) => {
    const p = info.get(id)!;
    const per = (f: (x: Fig) => number) => ({ mc: f(c.mc), mcg: f(c.mcg), lib: f(c.lib), fb: f(c.fb) });
    const allWeeks = c.mc.weeks.map((_w, k) => each(c, (x) => x.weeks[k]));
    return {
      n: String(p.name),
      h: handleOf(p.handle as string | null, String(p.slug)),
      img: portrait((p.photo_key as string | null) ?? null),
      fin: per((x) => dollars(x.fin)),
      rep: per((x) => dollars(x.rep)),
      proj: per((x) => dollars(projOf(x))),
      clk: per((x) => x.clk),
      form: {
        all: formOf(allWeeks, fw.daysIn),
        mc: formOf(c.mc.weeks, fw.daysIn),
        mcg: formOf(c.mcg.weeks, fw.daysIn),
        lib: formOf(c.lib.weeks, fw.daysIn),
        fb: formOf(c.fb.weeks, fw.daysIn),
      },
    };
  });

  /* last week's position for each of this week's positions: the same creators ranked on the 30 days ending a week
     ago */
  const lastWeek = {} as BrandOverviewData['lastWeek'];
  for (const place of ['all', ...PLACE_KEYS] as const) {
    const now = (c: PerPlace) => (place === 'all' ? total(c, 'fin') : c[place].fin + c[place].rep);
    const then = (c: PerPlace) => (place === 'all' ? total(c, 'rank') : c[place].rank);
    const nowOrder = top.map((_t, i) => i).sort((a, b2) => now(top[b2][1]) - now(top[a][1]));
    const thenOrder = top.map((_t, i) => i).sort((a, b2) => then(top[b2][1]) - then(top[a][1]));
    lastWeek[place] = nowOrder.map((ci) => thenOrder.indexOf(ci));
  }

  const sumOf = (arr: number[], a = 0, z = arr.length) => arr.slice(a, z).reduce((x, y) => x + y, 0);
  const pct = (now: number, before: number) => (before ? Math.round(((now - before) / before) * 100) : 0);
  const change30 = Object.fromEntries(
    METRICS.map((m) => [
      m,
      m === 'clicks'
        ? pct(sumOf(series.clicks), sumOf(prev.clicks))
        : pct(sumOf(series[m], 0, finalDays), sumOf(prev[m], 0, finalDays)),
    ]),
  ) as BrandOverviewData['change30'];
  const purchases = sumOf(series.purchases);
  const salesCents = sumOf(series.sales);

  return {
    brandId: b.id,
    finalDays,
    days: days.map((d) => shortDate(d)),
    series: { ...series, sales: series.sales.map(dollars) },
    projected: { ...projected, sales: projected.sales.map(dollars) },
    placements,
    creators,
    lastWeek,
    aov: purchases ? dollars(salesCents) / purchases : 1,
    imageBase: '/images/creators/',
    creatorHref: ROUTES.brandCreators + '#',
    csvName: b.slug + '-overview-',
    change30,
    creatorCount: new Set(people.filter((p) => p.status === 'active').map((p) => String(p.id))).size,
    campaigns: camps.map((c) => ({ slug: c.slug, name: c.name })),
    campaign: camp?.slug ?? null,
    formWeeks: fw.starts.slice(1).map((s) => shortDate(s)),
  };
}

/* ---- campaigns ---- */

const CAMPAIGN_STATUS = (status: string, startsOn: string, endsOn: string | null, today: string) =>
  status === 'draft'
    ? 'Draft'
    : status === 'archived' || (endsOn && endsOn < today)
      ? 'Ended'
      : startsOn > today
        ? 'Scheduled'
        : 'Live';

interface CampaignRow {
  id: string;
  slug: string;
  name: string;
  productName: string;
  productImageKey: string | null;
  startsOn: string;
  endsOn: string | null;
  status: string;
  creators: number;
}

async function campaignRows(brandId: string): Promise<CampaignRow[]> {
  const rows = (await db().execute(sql`
    select c.id, c.slug, c.name, c.product_name, c.product_image_key, to_char(c.starts_on, 'YYYY-MM-DD') as starts_on,
      to_char(c.ends_on, 'YYYY-MM-DD') as ends_on, c.status,
      (select count(*)::int from campaign_creators cc where cc.campaign_id = c.id and cc.status = 'active') as creators
    from campaigns c where c.brand_id = ${brandId} and c.status <> 'archived'
    order by c.starts_on, c.name`)) as unknown as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name),
    productName: String(r.product_name),
    productImageKey: (r.product_image_key as string | null) ?? null,
    startsOn: String(r.starts_on),
    endsOn: (r.ends_on as string | null) ?? null,
    status: String(r.status),
    creators: n(r.creators),
  }));
}

/** the name slug the campaign table's hash links use ("Holiday sets" > holiday-sets) */
const nameSlug = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Campaigns of a brand, with creators, dates, final and settling sales (to date) and status. */
export async function listCampaigns(brandRef: string): Promise<TableData> {
  const { b } = await brandFor(brandRef);
  const today = todayIso();
  const [camps, links, extra] = await Promise.all([campaignRows(b.id), linkFigures(b.id), unsplitFigures(b.id)]);
  const groups = withUnsplit(
    groupLinks(links, (l) => l.campaignId),
    extra,
    (g) => g.first.campaignId,
    (u) => u.campaignId,
  );
  const by = new Map(groups.map((g) => [g.first.campaignId, g]));
  return {
    head: ['Campaign', 'Creators', 'Dates', 'Final sales', 'Settling', 'Status'],
    rows: camps.map((c) => {
      const g = by.get(c.id);
      return [
        c.name,
        String(c.creators),
        shortDate(c.startsOn) + ' to ' + endLabel(c.endsOn),
        cents(g?.fin ?? 0),
        cents(g?.settling ?? 0),
        CAMPAIGN_STATUS(c.status, c.startsOn, c.endsOn, today),
      ];
    }),
  };
}

/** Each campaign's detail head: dates, product, sales final, settling and projected (to date), link count. */
export async function listCampaignDetails(brandRef: string): Promise<BrandCampaignDetail[]> {
  const { b } = await brandFor(brandRef);
  const today = todayIso();
  const cut = finalCutoff(today);
  const [camps, links, extra] = await Promise.all([campaignRows(b.id), linkFigures(b.id), unsplitFigures(b.id)]);
  const groups = withUnsplit(
    groupLinks(links, (l) => l.campaignId),
    extra,
    (g) => g.first.campaignId,
    (u) => u.campaignId,
  );
  const by = new Map(groups.map((g) => [g.first.campaignId, g]));
  return camps.map((c) => {
    const g = by.get(c.id);
    const fin = g?.fin ?? 0;
    const settling = g?.settling ?? 0;
    const setClicks = g?.setClicks ?? 0;
    /* projected: the settling days' clicks at the campaign's final sales per click, never under what is reported */
    const proj = Math.max(settling, g && g.finClicks ? Math.round((fin / g.finClicks) * setClicks) : 0);
    const recent = c.startsOn > addDays(today, -30) && c.startsOn <= cut;
    const lastFinal = cut;
    const span =
      c.startsOn === lastFinal
        ? [shortDate(c.startsOn)]
        : addDays(c.startsOn, 1) === lastFinal
          ? [shortDate(c.startsOn), shortDate(lastFinal)]
          : [shortDate(c.startsOn) + ' to ' + shortDate(lastFinal)];
    return {
      id: nameSlug(c.name) || c.slug,
      campaignId: c.id,
      status: CAMPAIGN_STATUS(c.status, c.startsOn, c.endsOn, today),
      name: c.name,
      creators: c.creators,
      endsOn: endLabel(c.endsOn),
      ...(recent ? { startedOn: shortDate(c.startsOn), finalSoFar: span } : {}),
      product: { src: productPhoto(c.productImageKey, c.id), alt: '', line: c.productName },
      sales: { final: dollars(fin), settling: dollars(settling), projected: dollars(fin + proj) },
      links: g?.links.length ?? 0,
    };
  });
}

/** The product photo and line shown on each campaign row. */
export async function listCampaignProducts(brandRef: string): Promise<TableData> {
  const { b } = await brandFor(brandRef);
  const camps = await campaignRows(b.id);
  return {
    head: ['Campaign', 'Product line', 'Photo'],
    rows: camps.map((c) => [
      c.name,
      c.productName,
      // the table adds ".jpg" to a file under /images; an https image link is used as it is
      /^https:\/\//.test(productPhoto(c.productImageKey))
        ? productPhoto(c.productImageKey)
        : productPhoto(c.productImageKey).replace(/\.(jpe?g|png|webp)$/i, ''),
    ]),
  };
}

/** a campaign by uuid, once the viewer may see its brand */
async function campaignFor(campaignId: string): Promise<{ id: string; brandId: string }> {
  const v = await requireActor('admin', 'brand');
  if (!z.uuid().safeParse(campaignId).success) notFound();
  const rows = (await db().execute(sql`select id, brand_id from campaigns where id = ${campaignId}`)) as unknown as {
    id: string;
    brand_id: string;
  }[];
  if (!rows[0]) notFound();
  assertBrand(v, rows[0].brand_id);
  return { id: rows[0].id, brandId: rows[0].brand_id };
}

const formWeeksDays = () => formWeekStarts().daysIn;

/** One campaign's creators tab: every creator with links in it, to date. */
export async function listCampaignCreators(campaignId: CampaignId): Promise<TableData> {
  const c = await campaignFor(campaignId);
  const [links, enrolled, extra] = await Promise.all([
    linkFigures(c.brandId, { campaignId: c.id }),
    db().execute(sql`
      select cr.id, cr.name, cr.handle, cr.slug,
        coalesce((select array_agg(p.placement::text) from creator_placements p where p.creator_id = cr.id), '{}') as placements
      from campaign_creators cc join creators cr on cr.id = cc.creator_id
      where cc.campaign_id = ${c.id} and cc.status = 'active'
      order by cr.name`) as unknown as Promise<Record<string, unknown>[]>,
    unsplitFigures(c.brandId, { campaignId: c.id }),
  ]);
  const daysIn = formWeeksDays();
  const groups = withUnsplit(
    groupLinks(links, (l) => l.creatorId),
    extra,
    (g) => g.first.creatorId,
    (u) => u.creatorId,
  ).sort((a, b) => b.fin + b.settling - (a.fin + a.settling));
  const seen = new Set(groups.map((g) => g.first.creatorId));
  return {
    // Id and Campaign id: hidden, for the admin's Remove from campaign
    head: [
      'Creator',
      'Handle',
      'Placements',
      'Clicks',
      'Purchases',
      'Final sales',
      'Settling',
      'Form',
      'Id',
      'Campaign id',
    ],
    rows: groups
      .map((g) => [
        g.first.creator,
        '@' + g.first.handle,
        placeList(g.places),
        int(g.clicks),
        int(g.purchases),
        cents(g.fin),
        cents(g.settling),
        formText(formOf(g.weeks, daysIn)),
        g.first.creatorId,
        c.id,
      ])
      .concat(
        enrolled
          .filter((r) => !seen.has(String(r.id)))
          .map((r) => [
            String(r.name),
            '@' + handleOf(r.handle as string | null, String(r.slug)),
            placeList(new Set(r.placements as PlacementKind[])),
            '0',
            '0',
            cents(0),
            cents(0),
            formText(formOf(new Array(daysIn.length).fill(0), daysIn)),
            String(r.id),
            c.id,
          ]),
      ),
  };
}

/** One campaign's placements tab, to date. Sales per click counts final sales over final days' clicks. */
export async function listCampaignPlacements(campaignId: CampaignId): Promise<TableData> {
  const c = await campaignFor(campaignId);
  const groups = groupLinks(await linkFigures(c.brandId, { campaignId: c.id }), (l) => l.placement);
  const by = new Map(groups.map((g) => [g.first.placement, g]));
  return {
    head: ['Placement', 'Clicks', 'Purchases', 'Final sales', 'Settling', 'Sales per click'],
    rows: PLACES.filter((p) => by.has(p)).map((p) => {
      const g = by.get(p)!;
      return [
        PLACEMENT_NAME[p],
        int(g.clicks),
        int(g.purchases),
        cents(g.fin),
        cents(g.settling),
        perClick(g.fin, g.finClicks),
      ];
    }),
  };
}

/** One campaign's tracking links, all of them (the table pages itself, 20 a page). */
export async function listCampaignLinks(campaignId: CampaignId, _page = 1): Promise<TableData> {
  const c = await campaignFor(campaignId);
  const links = await linkFigures(c.brandId, { campaignId: c.id });
  return {
    head: ['Creator', 'Placement', 'Link', 'Clicks', 'Purchases', 'Final sales'],
    rows: links.map((l) => [
      l.creator,
      PLACEMENT_NAME[l.placement],
      shownUrl(l.url),
      int(l.clicks),
      int(l.purchases),
      cents(l.fin),
    ]),
  };
}

/* ---- creators, placements, links ---- */

/** A brand's creators over the last 30 days, best first. Page 1 is the whole list (the table pages itself, 20 a
    page); page 2 is empty, for screens that still join two pages. */
export async function listBrandCreators(brandRef: string, page = 1): Promise<TableData> {
  const { b } = await brandFor(brandRef);
  if (page > 1)
    return { head: ['Creator', 'Handle', 'Campaign', 'Clicks', 'Purchases', 'Final sales', 'Settling'], rows: [] };
  const from = addDays(todayIso(), -30);
  const [links, enrolled, extra] = await Promise.all([
    linkFigures(b.id, { from }),
    db().execute(sql`
      select cr.id, cr.name, cr.handle, cr.slug, c.name as campaign,
        coalesce((select array_agg(p.placement::text) from creator_placements p where p.creator_id = cr.id), '{}') as placements
      from campaign_creators cc join campaigns c on c.id = cc.campaign_id join creators cr on cr.id = cc.creator_id
      where c.brand_id = ${b.id} and cc.status = 'active'
      order by cr.name, c.name`) as unknown as Promise<Record<string, unknown>[]>,
    unsplitFigures(b.id, { from }),
  ]);
  const daysIn = formWeeksDays();
  const groups = withUnsplit(
    groupLinks(links, (l) => l.creatorId),
    extra,
    (g) => g.first.creatorId,
    (u) => u.creatorId,
  );
  const seen = new Set(groups.map((g) => g.first.creatorId));
  /* creators on a campaign without a link yet still belong on the list, at zero */
  const waiting = new Map<
    string,
    { name: string; handle: string; campaigns: Set<string>; places: Set<PlacementKind> }
  >();
  for (const r of enrolled) {
    const id = String(r.id);
    if (seen.has(id)) continue;
    const w = waiting.get(id) ?? {
      name: String(r.name),
      handle: handleOf(r.handle as string | null, String(r.slug)),
      campaigns: new Set<string>(),
      places: new Set(r.placements as PlacementKind[]),
    };
    w.campaigns.add(String(r.campaign));
    waiting.set(id, w);
  }
  const rows = groups
    .sort((a, c) => c.fin + c.settling - (a.fin + a.settling))
    .map((g) => [
      g.first.creator,
      '@' + g.first.handle,
      [...g.campaigns].sort().join(', '),
      placeList(g.places),
      int(g.clicks),
      int(g.purchases),
      cents(g.fin),
      cents(g.settling),
      formText(formOf(g.weeks, daysIn)),
    ])
    .concat(
      [...waiting.values()].map((w) => [
        w.name,
        '@' + w.handle,
        [...w.campaigns].sort().join(', '),
        placeList(w.places),
        '0',
        '0',
        cents(0),
        cents(0),
        formText([0, 0, 0, 0, 0, 0]),
      ]),
    );
  return {
    head: [
      '#',
      'Creator',
      'Handle',
      'Campaigns',
      'Placements',
      'Clicks',
      'Purchases',
      'Final sales',
      'Settling',
      'Form',
    ],
    rows: rows.map((r, i) => [String(i + 1), ...r]),
  };
}

/** Placements compared across the brand's campaigns, last 30 days: final figures, plus what is still settling. */
export async function listPlacementTotals(brandRef: string): Promise<TableData> {
  const { b } = await brandFor(brandRef);
  const today = todayIso();
  const cut = finalCutoff(today);
  const from = addDays(today, -30);
  const rows = (await db().execute(sql`
    select l.placement,
      coalesce(sum(m.clicks), 0)::int as clicks,
      coalesce(sum(m.clicks) filter (where m.day <= ${cut}::date), 0)::int as fin_clicks,
      ${sql.join(
        (['detail_page_views', 'add_to_carts', 'purchases', 'units_sold', 'sales_cents'] as const).map(
          (
            col,
          ) => sql`coalesce(sum(m.${sql.raw(col)}) filter (where m.day <= ${cut}::date), 0)::float8 as ${sql.raw(col + '_fin')},
            coalesce(sum(m.${sql.raw(col)}) filter (where m.day > ${cut}::date), 0)::float8 as ${sql.raw(col + '_set')}`,
        ),
        sql`, `,
      )}
    from tracking_links l
    join link_daily_metrics m on m.link_id = l.id and m.day >= ${from}::date and m.day < ${today}::date
    where l.brand_id = ${b.id}
    group by l.placement`)) as unknown as Record<string, unknown>[];
  const by = new Map(rows.map((r) => [r.placement as PlacementKind, r]));
  const withSettling = (fin: number, set: number, money = false) =>
    (money ? cents(fin) : int(fin)) + (set ? ', +' + (money ? '$' + int(set / 100) : int(set)) + ' settling' : '');
  return {
    head: [
      'Placement',
      'Clicks',
      'Detail page views',
      'Add to carts',
      'Purchases',
      'Units sold',
      'Final sales',
      'Sales per click',
    ],
    rows: PLACES.filter((p) => by.has(p)).map((p) => {
      const r = by.get(p)!;
      const f = (col: string) => withSettling(n(r[col + '_fin']), n(r[col + '_set']));
      return [
        PLACEMENT_NAME[p],
        int(n(r.clicks)),
        f('detail_page_views'),
        f('add_to_carts'),
        f('purchases'),
        f('units_sold'),
        withSettling(n(r.sales_cents_fin), n(r.sales_cents_set), true),
        perClick(n(r.sales_cents_fin), n(r.fin_clicks)),
      ];
    }),
  };
}

/** A brand's tracking links, all of them, to date (the table pages itself). */
export async function listBrandTrackingLinks(brandRef: string): Promise<TableData> {
  const { b } = await brandFor(brandRef);
  const links = await linkFigures(b.id);
  return {
    head: ['Creator', 'Campaign', 'Placement', 'Link', 'Clicks', 'Purchases', 'Final sales'],
    rows: links.map((l) => [
      l.creator,
      l.campaign,
      PLACEMENT_NAME[l.placement],
      shownUrl(l.url),
      int(l.clicks),
      int(l.purchases),
      cents(l.fin),
    ]),
  };
}

/* ---- team ---- */

/** The brand's team (settings, and the admin's brand detail): its people, then open invites. */
export async function listBrandTeam(brandRef: string): Promise<TableData> {
  const { b } = await brandFor(brandRef);
  const [people, invited] = await Promise.all([
    db().execute(sql`
      select u.id, u.name, u.email, u.last_active_at, bm.role
      from brand_members bm join users u on u.id = bm.user_id
      where bm.brand_id = ${b.id} and u.deactivated_at is null
      order by bm.role, u.name`) as unknown as Promise<
      { id: string; name: string; email: string; last_active_at: Date | string | null; role: string }[]
    >,
    db().execute(sql`
      select distinct on (i.email) coalesce(i.name, '') as name, i.email, i.created_at
      from invites i
      where i.brand_id = ${b.id} and i.kind = 'brand-user' and i.accepted_at is null and i.revoked_at is null
        and i.expires_at > now()
        and not exists (select 1 from users u where u.email = i.email)
      order by i.email, i.created_at desc`) as unknown as Promise<
      { name: string; email: string; created_at: Date | string }[]
    >,
  ]);
  // Role (Owner, Member, Invited) and the Ids are for the screens' Remove button: hidden columns
  return {
    head: ['Name', 'Email', 'Last active', 'Role', 'Id', 'Brand id'],
    rows: people
      .map((p) => [
        p.name,
        p.email,
        p.last_active_at ? ago(new Date(p.last_active_at)) : 'Not yet',
        p.role === 'owner' ? 'Owner' : 'Member',
        p.id,
        b.id,
      ])
      .concat(
        invited.map((i) => [
          i.name || i.email.split('@')[0],
          i.email,
          'Invited ' + shortDate(new Date(i.created_at)),
          'Invited',
          '',
          b.id,
        ]),
      ),
  };
}

/* ---- search ---- */

/** The top bar search index for a role: a brand user's own creators, campaigns and links; an admin's brands,
    creators and campaigns. */
export async function getSearchIndex(role: 'brand' | 'admin'): Promise<SearchIndex> {
  // the brand screens' index is the active brand's: its own team, or an admin viewing it
  const v = role === 'admin' ? await requireActor('admin') : await requireActor('admin', 'brand');
  if (role === 'admin') {
    const [bs, cs, camps] = await Promise.all([
      db().execute(sql`
        select b.slug, b.name, ac.status,
          (select count(*)::int from campaigns c where c.brand_id = b.id and c.status <> 'archived') as campaigns
        from brands b left join amazon_connections ac on ac.brand_id = b.id
        where b.archived_at is null order by b.name`) as unknown as Promise<Record<string, unknown>[]>,
      db().execute(sql`
        select slug, name, handle, email from creators where status <> 'applied' order by name limit 2000`) as unknown as Promise<
        Record<string, unknown>[]
      >,
      db().execute(sql`
        select c.name, b.name as brand from campaigns c join brands b on b.id = c.brand_id
        where c.status <> 'archived' and b.archived_at is null order by c.name`) as unknown as Promise<
        Record<string, unknown>[]
      >,
    ]);
    const STATE: Record<string, string> = {
      connected: 'Connected',
      failed: 'Sync failed',
      expired: 'Reconnect needed',
      disconnected: 'Not connected',
    };
    const items: SearchItem[] = [
      ...bs.map((r) => ({
        group: 'Brands',
        title: String(r.name),
        sub:
          (r.status ? STATE[String(r.status)] : 'Not connected') +
          (n(r.campaigns) ? ', ' + n(r.campaigns) + (n(r.campaigns) === 1 ? ' campaign' : ' campaigns') : ''),
        href: ROUTES.adminBrands + '/' + String(r.slug),
      })),
      ...cs.map((r) => ({
        group: 'Creators',
        title: String(r.name),
        sub: '@' + handleOf(r.handle as string | null, String(r.slug)),
        href: ROUTES.adminCreators + '/' + String(r.slug),
        extra: String(r.email),
      })),
      ...camps.map((r) => ({
        group: 'Campaigns',
        title: String(r.name),
        sub: String(r.brand),
        href: ROUTES.adminCampaigns + '#' + nameSlug(String(r.name)),
      })),
    ];
    return {
      groups: ['Brands', 'Creators', 'Campaigns'],
      items,
      none: 'Search looks at brand names, creator names, handles and emails, and campaign names.',
    };
  }
  const brandId = await activeBrandId(v);
  const none = 'Search looks at creator names and handles, campaign names and tracking links.';
  if (!brandId) return { groups: ['Creators', 'Campaigns', 'Tracking links'], items: [], none };
  assertBrand(v, brandId);
  const [camps, links] = await Promise.all([campaignRows(brandId), linkFigures(brandId, { from: todayIso() })]);
  const creators = groupLinks(links, (l) => l.creatorId);
  const items: SearchItem[] = [
    ...creators.map((g) => ({
      group: 'Creators',
      title: g.first.creator,
      sub: '@' + g.first.handle,
      href: ROUTES.brandCreators + '#' + g.first.handle.toLowerCase().replace(/[^a-z0-9.]+/g, ''),
    })),
    ...camps.map((c) => ({
      group: 'Campaigns',
      title: c.name,
      sub:
        c.creators + (c.creators === 1 ? ' creator' : ' creators') + (c.endsOn ? ', ends ' + shortDate(c.endsOn) : ''),
      href: ROUTES.brandCampaigns + '#' + nameSlug(c.name),
    })),
    ...links.map((l) => ({
      group: 'Tracking links',
      title: l.creator + ', ' + PLACEMENT_NAME[l.placement],
      sub: l.campaign,
      href: ROUTES.brandLinks,
      extra: l.placement,
    })),
  ];
  return { groups: ['Creators', 'Campaigns', 'Tracking links'], items, none };
}

/* ---- the brand user's setup invite ---- */

/** A brand user's setup invite by its token: the brand, who it's for, and (once the brand is connected) the
    profile and marketplace it runs on. Null when the token isn't a live brand-user invite. */
export async function getBrandInvite(token: string): Promise<BrandInvite | null> {
  const inv = await findInvite(token, 'brand-user');
  if (!inv || !inv.brandId) return null;
  const rows = (await db().execute(sql`
    select b.slug, b.name, b.marketplace, ac.profile_name
    from brands b left join amazon_connections ac on ac.brand_id = b.id
    where b.id = ${inv.brandId}`)) as unknown as {
    slug: string;
    name: string;
    marketplace: string;
    profile_name: string | null;
  }[];
  const b = rows[0];
  if (!b) return null;
  return {
    brandId: b.slug,
    brand: b.name,
    name: inv.name ?? '',
    email: inv.email,
    profiles: b.profile_name ? [b.profile_name] : [],
    marketplaces: [b.marketplace.charAt(0).toUpperCase() + b.marketplace.slice(1)],
  };
}
