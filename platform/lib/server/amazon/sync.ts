/* AIC Creator Platform: the Amazon sync for one brand (scheduled every 4 hours, see jobs.ts, or run on demand).

   Amazon revises Attribution figures at 1, 7 and 28 days, so each run asks for the last 30 days (in the profile's
   timezone, up to today) and replaces that window with Amazon's latest view:
   - report rows are matched to tracking links by (aa_campaignid, aa_adgroupid, aa_creativeid) and upserted into
     link_daily_metrics, promoted and "total" (promoted plus brand halo) figures both;
   - rows whose tags match no link here go to unmatched_daily_metrics (the "unattributed" row);
   - a row reading all zeros for a link with fewer than 10 lifetime clicks is flagged masked (Amazon hides tags
     under 10 clicks by reporting zeros);
   - rows in the window that Amazon no longer reports are removed (for API links; imported links keep their CSV
     figures), so running the sync twice gives the same result;
   - the same report grouped by CAMPAIGN and by ADGROUP gives the AIC campaigns' and creators' totals, which count
     the clicks (and sales) of links Amazon hides per link; what they hold beyond the links' figures goes to
     unsplit_daily_metrics, so links plus unsplit rows add up to Amazon's own campaign total.

   Stored figures are never traded for a worse answer. If Amazon refuses either report, or sends one missing most of
   the clicks it gave before (an empty or cut-off answer, or another advertiser's report), the run fails, says so, and
   changes nothing. After an outage the window reaches back far enough to cover the days that were missed (Amazon
   keeps about 90), and once a day to the oldest sale it hasn't put on a link yet. On those older days figures are
   only ever added or updated, never removed.

   The report is filtered to the brand's advertiser in the profile (amazon_connections.advertiser_id; filled in on
   the first run for a connection saved before it was stored, when the profile has one advertiser). A profile with
   several advertisers and none chosen fails the run with a message asking someone to choose.

   Each run has a sync_runs row: 'running' when it starts (so monitoring sees it), then 'ok' or 'failed' with the
   row count and a message that never holds a secret. All of a run's figures are written in one transaction, under a
   per-brand lock. On failure the connection records the error, and once the failure is final (or can't be fixed by
   retrying) an alert goes out: Discord, email to the sync-alerts recipients, and the admins' bell. */
import 'server-only';
import { and, between, eq, gte, inArray, lt, ne, or, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { Tx } from '@/db/client';
import {
  amazonConnections,
  brands,
  campaignCreators,
  campaigns,
  linkDailyMetrics,
  syncRuns,
  trackingLinks,
  unmatchedDailyMetrics,
  unsplitDailyMetrics,
} from '@/db/schema';
import { safeErrorMessage } from '../action';
import { db } from '../db';
import { queueStatementRecompute } from '../money/jobs';
import { alertAmazonProblem } from './alerts';
import { resolveAdvertiser } from './advertisers';
import {
  addDays,
  AmazonError,
  AmazonIncompleteError,
  AmazonNeedsAdvertiserError,
  AmazonRequestError,
  type AmazonClient,
  type GroupRow,
  type ReportRow,
} from './client';
import { withSession } from './tokens';

export const SYNC_DAYS = 30;
/** how far back a run may reach: about what Amazon keeps */
export const MAX_SYNC_DAYS = 90;
/** a brand with more links than this only reaches back for an outage: a Worker holds the whole report in memory */
const REACH_BACK_LINKS = 1_000;
/** the guard against an incomplete report: with at least this many clicks stored, a report under half of them fails */
const GUARD_MIN_CLICKS = 20;
/** how long an archived brand keeps syncing: its last clicks have 14 days to sell, and Amazon revises for 28 */
export const ARCHIVED_SYNC_DAYS = 45;

export interface SyncOptions {
  /** 'daily', 'manual', 'connect' (stored on the run) */
  trigger?: string;
  now?: Date;
  client?: AmazonClient;
  /** false while the job queue will still retry a temporary failure: no alert yet */
  finalAttempt?: boolean;
  days?: number;
}

export interface SyncResult {
  status: 'ok' | 'failed' | 'skipped';
  runId: string | null;
  message: string;
  rowsIn: number;
  matched: number;
  unmatched: number;
  masked: number;
  /** campaign and creator rows holding what Amazon reports beyond the links' figures */
  unsplit: number;
  /** the caller (the job) should try again later */
  retry: boolean;
}

/** today in the profile's timezone (UTC when it has none or an unknown one) */
export function todayIn(timezone: string | null, now: Date): string {
  if (timezone) {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(now);
    } catch {
      // an unknown timezone: fall back to UTC
    }
  }
  return now.toISOString().slice(0, 10);
}

export function syncWindow(timezone: string | null, now: Date, days = SYNC_DAYS) {
  const endDate = todayIn(timezone, now);
  return { startDate: addDays(endDate, -(days - 1)), endDate };
}

/** The first day a run asks for: 30 days back, or further when that would leave a gap. `lastGoodDay` is the last good
    sync's day: everything since 29 days before it can still have changed. `oldestHiddenSale`: a sale Amazon hasn't put
    on a link yet, which it may have done since. */
export function reachBack(
  window: { startDate: string; endDate: string },
  opts: { lastGoodDay: string | null; oldestHiddenSale: string | null },
): string {
  const limit = addDays(window.endDate, -(MAX_SYNC_DAYS - 1));
  const wanted = [window.startDate];
  if (opts.lastGoodDay) wanted.push(addDays(opts.lastGoodDay, -(SYNC_DAYS - 1)));
  if (opts.oldestHiddenSale) wanted.push(opts.oldestHiddenSale);
  const first = wanted.sort()[0];
  return first < limit ? limit : first;
}

/** the key for a tag; "/" can't appear in an aa_* value, so it separates them unambiguously */
export const tagKey = (campaignId: string, adGroupId: string, creativeId: string) =>
  `${campaignId}/${adGroupId}/${creativeId}`;

const METRICS = [
  'clicks',
  'detailPageViews',
  'addToCarts',
  'purchases',
  'unitsSold',
  'salesCents',
  'totalDetailPageViews',
  'totalAddToCarts',
  'totalPurchases',
  'totalUnitsSold',
  'totalSalesCents',
] as const;
type Metrics = Record<(typeof METRICS)[number], number>;

const zeroMetrics = (): Metrics => Object.fromEntries(METRICS.map((m) => [m, 0])) as Metrics;
const allZero = (m: Metrics) => METRICS.every((k) => m[k] === 0);
const clampInt = (n: number) => Math.max(-2_147_483_648, Math.min(2_147_483_647, n));

interface WriteCounts {
  matched: number;
  unmatched: number;
  masked: number;
  unsplit: number;
}

/** the brand's links by tag key, read before the report is fetched (a link made during the fetch is matched by the
    next run) */
export async function linksByTag(brandId: string): Promise<Map<string, string>> {
  const links = await db()
    .select({
      id: trackingLinks.id,
      a: trackingLinks.aaCampaignId,
      b: trackingLinks.aaAdgroupId,
      c: trackingLinks.aaCreativeId,
    })
    .from(trackingLinks)
    .where(eq(trackingLinks.brandId, brandId));
  return new Map(links.map((l) => [tagKey(l.a, l.b, l.c), l.id]));
}

/** The report folded in as each page arrives: one entry per link and day, and per unmatched tag and day, so a
    large report is never held whole. */
export class ReportFold {
  readonly perLink = new Map<string, { linkId: string; day: string; m: Metrics }>();
  readonly perTag = new Map<
    string,
    { day: string; tag: string; clicks: number; purchases: number; salesCents: number }
  >();
  readonly windowClicks = new Map<string, number>();
  /** each reported link's campaign and ad group (aa_campaignid, aa_adgroupid) */
  readonly linkGroup = new Map<string, { campaign: string; adGroup: string }>();
  rowsIn = 0;

  constructor(
    private readonly byTag: Map<string, string>,
    private readonly window: { startDate: string; endDate: string },
  ) {}

  /** start again (a fetch retried after a refreshed token sends every page again) */
  reset(): void {
    this.perLink.clear();
    this.perTag.clear();
    this.windowClicks.clear();
    this.linkGroup.clear();
    this.rowsIn = 0;
  }

  add(rows: ReportRow[]): void {
    this.rowsIn += rows.length;
    for (const r of rows) {
      if (r.date < this.window.startDate || r.date > this.window.endDate) continue;
      const tag = tagKey(r.campaignId, r.adGroupId, r.creativeId);
      const linkId = this.byTag.get(tag);
      if (linkId) {
        const k = linkId + '|' + r.date;
        const cur = this.perLink.get(k) ?? { linkId, day: r.date, m: zeroMetrics() };
        for (const m of METRICS) cur.m[m] = clampInt(cur.m[m] + r[m]);
        this.perLink.set(k, cur);
        this.windowClicks.set(linkId, (this.windowClicks.get(linkId) ?? 0) + r.clicks);
        this.linkGroup.set(linkId, { campaign: r.campaignId, adGroup: r.adGroupId });
      } else {
        const k = tag + '|' + r.date;
        const cur = this.perTag.get(k) ?? {
          day: r.date,
          tag: tag.slice(0, 800),
          clicks: 0,
          purchases: 0,
          salesCents: 0,
        };
        cur.clicks = clampInt(cur.clicks + r.clicks);
        cur.purchases = clampInt(cur.purchases + r.purchases);
        cur.salesCents += r.salesCents;
        this.perTag.set(k, cur);
      }
    }
  }
}

/** the brand's AIC campaigns and enrolments by their Amazon ids: aa_campaignid to the campaign, and
    "aa_campaignid/aa_adgroupid" to the campaign and creator */
export interface BrandGroups {
  campaigns: Map<string, string>;
  adGroups: Map<string, { campaignId: string; creatorId: string }>;
}

export async function brandGroups(brandId: string): Promise<BrandGroups> {
  const [camps, enrolments] = await Promise.all([
    db().select({ id: campaigns.id, aa: campaigns.aaCampaignId }).from(campaigns).where(eq(campaigns.brandId, brandId)),
    db()
      .select({
        campaignId: campaignCreators.campaignId,
        creatorId: campaignCreators.creatorId,
        aaCampaign: campaigns.aaCampaignId,
        aaAdgroup: campaignCreators.aaAdgroupId,
      })
      .from(campaignCreators)
      .innerJoin(campaigns, eq(campaigns.id, campaignCreators.campaignId))
      .where(eq(campaigns.brandId, brandId)),
  ]);
  return {
    campaigns: new Map(camps.map((c) => [c.aa, c.id])),
    adGroups: new Map(
      enrolments.map((e) => [e.aaCampaign + '/' + e.aaAdgroup, { campaignId: e.campaignId, creatorId: e.creatorId }]),
    ),
  };
}

/** The CAMPAIGN and ADGROUP reports folded in: only the brand's own AIC campaigns and creators, summed per day. */
export class GroupFold {
  readonly campaign = new Map<string, { aa: string; day: string; m: Metrics }>();
  readonly adGroup = new Map<string, { aa: string; aaGroup: string; day: string; m: Metrics }>();
  rowsIn = 0;
  /** a few rows that matched none of the brand's campaigns or ad groups, as "level campaignId/name adGroupId/name"
      (Amazon's ids and our tag values, nothing secret), for the log when nothing matched */
  readonly unplaced = new Set<string>();

  constructor(
    private readonly groups: BrandGroups,
    private readonly window: { startDate: string; endDate: string },
  ) {}

  reset(): void {
    this.campaign.clear();
    this.adGroup.clear();
    this.rowsIn = 0;
    this.unplaced.clear();
  }

  private note(r: GroupRow): void {
    if (this.unplaced.size < 8) {
      this.unplaced.add(
        `${r.level} ${r.campaignId}/${r.campaignName ?? '-'}` +
          (r.level === 'ADGROUP' ? ` ${r.adGroupId ?? '-'}/${r.adGroupName ?? '-'}` : ''),
      );
    }
  }

  /** our aa_campaignid for a row: Amazon may send it as the id or as the name */
  private campaignOf(r: GroupRow): string | null {
    for (const v of [r.campaignId, r.campaignName]) if (v && this.groups.campaigns.has(v)) return v;
    return null;
  }

  add(rows: GroupRow[]): void {
    this.rowsIn += rows.length;
    for (const r of rows) {
      if (r.date < this.window.startDate || r.date > this.window.endDate) continue;
      const aa = this.campaignOf(r);
      if (!aa) {
        this.note(r);
        continue;
      }
      if (r.level === 'CAMPAIGN') {
        const k = aa + '|' + r.date;
        const cur = this.campaign.get(k) ?? { aa, day: r.date, m: zeroMetrics() };
        for (const m of METRICS) cur.m[m] = clampInt(cur.m[m] + r[m]);
        this.campaign.set(k, cur);
        continue;
      }
      const aaGroup = [r.adGroupId, r.adGroupName].find((v) => v && this.groups.adGroups.has(aa + '/' + v));
      if (!aaGroup) {
        this.note(r);
        continue;
      }
      const k = aa + '/' + aaGroup + '|' + r.date;
      const cur = this.adGroup.get(k) ?? { aa, aaGroup, day: r.date, m: zeroMetrics() };
      for (const m of METRICS) cur.m[m] = clampInt(cur.m[m] + r[m]);
      this.adGroup.set(k, cur);
    }
  }
}

export interface UnsplitRow extends Metrics {
  campaignId: string;
  creatorId: string | null;
  day: string;
}

/** Per day, what the creators' (ad groups') totals hold beyond their links' figures, then what the campaigns' totals
    hold beyond their links' figures and those creator rows. Each metric on its own, never below zero.

    Amazon hides a creator's total too while it is under 10 clicks, so a new creator's first clicks and sales are only
    in the campaign's. It still lists their hidden links, as zeros, on the days they were used: when just one creator
    without a total of their own was listed that day, the campaign's remainder is theirs. With several it can't be
    told, and the row keeps no creator. */
export function unsplitRows(fold: ReportFold, groups: GroupFold, brand: BrandGroups): UnsplitRow[] {
  const linkSum = new Map<string, Metrics>();
  const addTo = (k: string, m: Metrics) => {
    const cur = linkSum.get(k) ?? zeroMetrics();
    for (const x of METRICS) cur[x] += m[x];
    linkSum.set(k, cur);
  };
  /* per campaign and day: the creators with a link listed as zeros */
  const listed = new Map<string, Set<string>>();
  for (const { linkId, day, m } of fold.perLink.values()) {
    const g = fold.linkGroup.get(linkId);
    if (!g) continue;
    addTo('c:' + g.campaign + '|' + day, m);
    addTo('g:' + g.campaign + '/' + g.adGroup + '|' + day, m);
    if (allZero(m)) {
      const k = g.campaign + '|' + day;
      listed.set(k, (listed.get(k) ?? new Set()).add(g.adGroup));
    }
  }
  const beyond = (total: Metrics, ...parts: (Metrics | undefined)[]) => {
    const out = zeroMetrics();
    for (const x of METRICS) out[x] = Math.max(0, total[x] - parts.reduce((a, p) => a + (p?.[x] ?? 0), 0));
    return out;
  };
  const out: UnsplitRow[] = [];
  for (const g of groups.adGroup.values()) {
    const who = brand.adGroups.get(g.aa + '/' + g.aaGroup)!;
    const rest = beyond(g.m, linkSum.get('g:' + g.aa + '/' + g.aaGroup + '|' + g.day));
    if (allZero(rest)) continue;
    out.push({ campaignId: who.campaignId, creatorId: who.creatorId, day: g.day, ...rest });
    addTo('u:' + g.aa + '|' + g.day, rest);
  }
  for (const c of groups.campaign.values()) {
    const rest = beyond(c.m, linkSum.get('c:' + c.aa + '|' + c.day), linkSum.get('u:' + c.aa + '|' + c.day));
    if (allZero(rest)) continue;
    const could = new Set<string>();
    for (const aaGroup of listed.get(c.aa + '|' + c.day) ?? []) {
      const own = groups.adGroup.get(c.aa + '/' + aaGroup + '|' + c.day);
      const who = brand.adGroups.get(c.aa + '/' + aaGroup);
      if (who && (!own || allZero(own.m))) could.add(who.creatorId);
    }
    const creatorId = could.size === 1 ? [...could][0] : null;
    out.push({ campaignId: brand.campaigns.get(c.aa)!, creatorId, day: c.day, ...rest });
  }
  return out;
}

/** one log line per sync: per AIC campaign and day (the last 7 with anything), Amazon's campaign clicks against the
    links' clicks, so a gap between the console and the links can be traced. Counts only, nothing secret. */
export function groupSummary(brandId: string, fold: ReportFold, grouped: GroupFold, unsplit: UnsplitRow[]): string {
  const links = new Map<string, number>();
  for (const { linkId, day, m } of fold.perLink.values()) {
    const g = fold.linkGroup.get(linkId);
    if (g) links.set(g.campaign + '|' + day, (links.get(g.campaign + '|' + day) ?? 0) + m.clicks);
  }
  const keys = new Set([...grouped.campaign.keys(), ...links.keys()]);
  const days = [...keys]
    .sort()
    .slice(-7)
    .map(
      (k) => `${k.replace('|', ' ')}: amazon ${grouped.campaign.get(k)?.m.clicks ?? '-'} / links ${links.get(k) ?? 0}`,
    );
  return (
    `[amazon] grouped reports for brand ${brandId}: ${grouped.rowsIn} rows, ${grouped.campaign.size} campaign-days and ` +
    `${grouped.adGroup.size} creator-days ours, ${unsplit.length} unsplit rows; clicks ${days.join('; ') || 'none'}`
  );
}

/** the oldest day before the usual window with a sale Amazon hasn't put on one link yet (null: none) */
async function oldestHiddenSale(brandId: string, core: { startDate: string; endDate: string }): Promise<string | null> {
  const [r] = (await db().execute(sql`
    select to_char(min(day), 'YYYY-MM-DD') as day from unsplit_daily_metrics
    where brand_id = ${brandId} and day < ${core.startDate}::date
      and day >= ${addDays(core.endDate, -(MAX_SYNC_DAYS - 1))}::date
      and (sales_cents <> 0 or total_sales_cents <> 0)`)) as unknown as { day: string | null }[];
  return r?.day ?? null;
}

/** Refuses a report that would erase figures Amazon gave before (AmazonIncompleteError), and answers which days
    before the usual window may be rewritten: those Amazon still reports in full. The last two days are left out of the
    comparison, since they are still filling. */
async function checkAgainstStored(
  brandId: string,
  window: { startDate: string; endDate: string },
  core: { startDate: string; endDate: string },
  fold: ReportFold,
  grouped: GroupFold,
  unsplit: readonly UnsplitRow[],
): Promise<string[]> {
  const rows = (await db().execute(sql`
    select to_char(x.day, 'YYYY-MM-DD') as day, sum(x.clicks)::int as clicks, bool_or(x.beyond) as beyond
    from (
      select m.day, m.clicks, false as beyond
      from link_daily_metrics m join tracking_links l on l.id = m.link_id
      where l.brand_id = ${brandId} and l.source = 'api'
        and m.day between ${window.startDate}::date and ${window.endDate}::date
      union all
      select u.day, u.clicks, true
      from unsplit_daily_metrics u
      where u.brand_id = ${brandId} and u.day between ${window.startDate}::date and ${window.endDate}::date
    ) x
    group by x.day`)) as unknown as { day: string; clicks: number; beyond: boolean }[];
  const now = new Map<string, number>();
  for (const { day, m } of fold.perLink.values()) now.set(day, (now.get(day) ?? 0) + m.clicks);
  for (const u of unsplit) now.set(u.day, (now.get(u.day) ?? 0) + u.clicks);

  const settled = addDays(core.endDate, -2);
  const compared = (day: string) => day >= core.startDate && day <= settled;
  const had = rows.reduce((a, r) => a + (compared(r.day) ? Number(r.clicks) : 0), 0);
  const has = [...now].reduce((a, [day, n]) => a + (compared(day) ? n : 0), 0);
  const lostTotals = rows.some((r) => r.beyond) && !grouped.campaign.size && !grouped.adGroup.size;
  if (lostTotals || (had >= GUARD_MIN_CLICKS && has < had / 2)) {
    console.warn(`[amazon] brand ${brandId}: incomplete report, ${has} clicks against ${had} stored`);
    throw new AmazonIncompleteError();
  }
  const stored = new Map(rows.map((r) => [r.day, Number(r.clicks)]));
  return [...now].filter(([day, n]) => day < core.startDate && n > 0 && n >= (stored.get(day) ?? 0)).map(([d]) => d);
}

/** replace the window's figures with the folded report's, for one brand, inside `tx` */
export async function writeReport(
  tx: Tx,
  brandId: string,
  window: { startDate: string; endDate: string },
  fold: ReportFold,
  /** the campaign and creator rows beyond the links (empty when the grouped report wasn't available) */
  unsplit: UnsplitRow[] = [],
  /** the days to rewrite: from `from` on, and these older ones (default: the whole window) */
  days: { from: string; olderDays: readonly string[] } = { from: window.startDate, olderDays: [] },
): Promise<WriteCounts> {
  // one sync per brand writes at a time (a manual retry and the daily run can overlap)
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'amazon-sync:' + brandId}))`);
  const stamp = new Date();
  const { perLink, perTag, windowClicks } = fold;
  const older = new Set(days.olderDays);
  const takes = (day: string) => day >= days.from || older.has(day);
  const rewritten = (day: PgColumn) =>
    older.size ? or(gte(day, days.from), inArray(day, [...older])) : gte(day, days.from);

  // lifetime clicks before the window, to tell a masked row (a tag under 10 clicks) from a quiet day
  const before = new Map<string, number>();
  if (perLink.size) {
    const prior = await tx
      .select({
        linkId: linkDailyMetrics.linkId,
        clicks: sql<number>`coalesce(sum(${linkDailyMetrics.clicks}), 0)::int`,
      })
      .from(linkDailyMetrics)
      .innerJoin(trackingLinks, eq(trackingLinks.id, linkDailyMetrics.linkId))
      .where(and(eq(trackingLinks.brandId, brandId), lt(linkDailyMetrics.day, window.startDate)))
      .groupBy(linkDailyMetrics.linkId);
    for (const p of prior) before.set(p.linkId, Number(p.clicks));
  }

  let masked = 0;
  const taken = [...perLink.values()].filter((r) => takes(r.day));
  const values = taken.map(({ linkId, day, m }) => {
    const lifetime = (before.get(linkId) ?? 0) + (windowClicks.get(linkId) ?? 0);
    const isMasked = allZero(m) && lifetime < 10;
    if (isMasked) masked++;
    return { linkId, day, ...m, masked: isMasked, syncedAt: stamp };
  });
  for (let i = 0; i < values.length; i += 1000) {
    await tx
      .insert(linkDailyMetrics)
      .values(values.slice(i, i + 1000))
      .onConflictDoUpdate({
        target: [linkDailyMetrics.linkId, linkDailyMetrics.day],
        set: {
          clicks: sql`excluded.clicks`,
          detailPageViews: sql`excluded.detail_page_views`,
          addToCarts: sql`excluded.add_to_carts`,
          purchases: sql`excluded.purchases`,
          unitsSold: sql`excluded.units_sold`,
          salesCents: sql`excluded.sales_cents`,
          totalDetailPageViews: sql`excluded.total_detail_page_views`,
          totalAddToCarts: sql`excluded.total_add_to_carts`,
          totalPurchases: sql`excluded.total_purchases`,
          totalUnitsSold: sql`excluded.total_units_sold`,
          totalSalesCents: sql`excluded.total_sales_cents`,
          masked: sql`excluded.masked`,
          syncedAt: sql`excluded.synced_at`,
        },
      });
  }
  // days Amazon no longer reports for the brand's API links
  await tx.delete(linkDailyMetrics).where(
    and(
      inArray(
        linkDailyMetrics.linkId,
        tx
          .select({ id: trackingLinks.id })
          .from(trackingLinks)
          .where(and(eq(trackingLinks.brandId, brandId), eq(trackingLinks.source, 'api'))),
      ),
      between(linkDailyMetrics.day, window.startDate, window.endDate),
      rewritten(linkDailyMetrics.day),
      ne(linkDailyMetrics.syncedAt, stamp),
    ),
  );

  // the sync owns the 'api' unmatched rows only; rows a CSV import saved ('imported') are left alone
  const unmatched = [...perTag.values()]
    .filter((u) => takes(u.day))
    .map((u) => ({
      brandId,
      day: u.day,
      tagKey: u.tag,
      source: 'api' as const,
      clicks: u.clicks,
      purchases: u.purchases,
      salesCents: u.salesCents,
      syncedAt: stamp,
    }));
  for (let i = 0; i < unmatched.length; i += 1000) {
    await tx
      .insert(unmatchedDailyMetrics)
      .values(unmatched.slice(i, i + 1000))
      .onConflictDoUpdate({
        target: [
          unmatchedDailyMetrics.brandId,
          unmatchedDailyMetrics.day,
          unmatchedDailyMetrics.tagKey,
          unmatchedDailyMetrics.source,
        ],
        set: {
          clicks: sql`excluded.clicks`,
          purchases: sql`excluded.purchases`,
          salesCents: sql`excluded.sales_cents`,
          syncedAt: sql`excluded.synced_at`,
        },
      });
  }
  await tx
    .delete(unmatchedDailyMetrics)
    .where(
      and(
        eq(unmatchedDailyMetrics.brandId, brandId),
        eq(unmatchedDailyMetrics.source, 'api'),
        between(unmatchedDailyMetrics.day, window.startDate, window.endDate),
        rewritten(unmatchedDailyMetrics.day),
        ne(unmatchedDailyMetrics.syncedAt, stamp),
      ),
    );

  // the window's unsplit rows are replaced whole: they're worked out afresh from this run's report
  await tx
    .delete(unsplitDailyMetrics)
    .where(
      and(
        eq(unsplitDailyMetrics.brandId, brandId),
        between(unsplitDailyMetrics.day, window.startDate, window.endDate),
        rewritten(unsplitDailyMetrics.day),
      ),
    );
  const extra = unsplit.filter((u) => takes(u.day)).map((u) => ({ brandId, ...u, syncedAt: stamp }));
  for (let i = 0; i < extra.length; i += 1000) await tx.insert(unsplitDailyMetrics).values(extra.slice(i, i + 1000));

  return { matched: values.length, unmatched: unmatched.length, masked, unsplit: extra.length };
}

/** an error as a fixed sentence safe to store and show, and whether trying again could help. Amazon's own text and
    anything unexpected go to the server log only. */
function describeFailure(err: unknown, brandId: string): { message: string; retryable: boolean; kind: string } {
  if (err instanceof AmazonError) {
    console.warn(`[amazon] sync for brand ${brandId} failed: ${err.logLine()}`);
    return { message: err.message, retryable: err.retryable, kind: err.kind };
  }
  const name = (err as { name?: string })?.name ?? 'Error';
  console.error(`[amazon] sync for brand ${brandId} failed: ${name}: ${safeErrorMessage(err)}`);
  return {
    message: 'An unexpected error stopped the sync. The server log has the details.',
    retryable: true,
    kind: 'unknown',
  };
}

export async function syncBrand(brandId: string, opts: SyncOptions = {}): Promise<SyncResult> {
  const now = opts.now ?? new Date();
  const empty = { rowsIn: 0, matched: 0, unmatched: 0, masked: 0, unsplit: 0 };
  const [conn] = await db()
    .select({
      status: amazonConnections.status,
      profileId: amazonConnections.profileId,
      timezone: amazonConnections.timezone,
      lastGoodSyncAt: amazonConnections.lastGoodSyncAt,
      brandName: brands.name,
      archivedAt: brands.archivedAt,
    })
    .from(amazonConnections)
    .innerJoin(brands, eq(brands.id, amazonConnections.brandId))
    .where(eq(amazonConnections.brandId, brandId))
    .limit(1);
  // an archived brand's last clicks still earn: it syncs on until their sales are final
  const longArchived =
    !!conn?.archivedAt && now.getTime() - conn.archivedAt.getTime() > ARCHIVED_SYNC_DAYS * 86_400_000;
  if (!conn || (conn.status !== 'connected' && conn.status !== 'failed') || !conn.profileId || longArchived) {
    return {
      status: 'skipped',
      runId: null,
      message: 'Amazon Ads is not connected for this brand, or no profile is chosen.',
      retry: false,
      ...empty,
    };
  }

  // a run left 'running' by a process that died never finishes on its own
  await db()
    .update(syncRuns)
    .set({ status: 'failed', error: 'The sync stopped before it finished.', finishedAt: now })
    .where(
      and(
        eq(syncRuns.brandId, brandId),
        eq(syncRuns.status, 'running'),
        lt(syncRuns.startedAt, new Date(now.getTime() - 60 * 60_000)),
      ),
    );
  const [run] = await db()
    .insert(syncRuns)
    .values({ brandId, kind: 'amazon-daily', status: 'running', trigger: opts.trigger ?? 'manual', startedAt: now })
    .returning({ id: syncRuns.id });

  /** the days every run rewrites; `window` may start earlier (reachBack) */
  const core = syncWindow(conn.timezone, now, opts.days ?? SYNC_DAYS);
  let window = core;
  let rowsIn = 0;
  try {
    const [byTag, groups] = await Promise.all([linksByTag(brandId), brandGroups(brandId)]);
    if (opts.days === undefined) {
      window = {
        startDate: reachBack(core, {
          lastGoodDay: conn.lastGoodSyncAt ? todayIn(conn.timezone, conn.lastGoodSyncAt) : null,
          // once a day is enough for these, and only while the report stays small enough to hold
          oldestHiddenSale:
            byTag.size <= REACH_BACK_LINKS && (opts.trigger !== 'daily' || now.getUTCHours() < 4)
              ? await oldestHiddenSale(brandId, core)
              : null,
        }),
        endDate: core.endDate,
      };
    }
    let fold = new ReportFold(byTag, window);
    let grouped = new GroupFold(groups, window);
    await withSession(
      brandId,
      async (s) => {
        // only the brand's own advertiser: a vendor profile can hold other brands' advertisers too
        const advertiserId = await resolveAdvertiser(s, now);
        if (!advertiserId) throw new AmazonNeedsAdvertiserError();
        const call = {
          region: s.region,
          accessToken: s.accessToken,
          brandId,
          profileId: s.profileId ?? conn.profileId!,
        };
        const filter = { advertiserIds: [advertiserId] };
        const fetchAll = async () => {
          fold = new ReportFold(byTag, window);
          grouped = new GroupFold(groups, window);
          const n = await s.client.streamPerformanceReport(call, window, filter, (rows) => fold.add(rows));
          if (!groups.campaigns.size) return n;
          // the campaigns' and creators' totals (they count links Amazon hides per link). Without them the hidden
          // sales would vanish from the screens and statements, so a refusal fails the run like any other error.
          for (const level of ['CAMPAIGN', 'ADGROUP'] as const) {
            await s.client.streamGroupReport(call, window, filter, level, (rows) => grouped.add(rows));
          }
          return n;
        };
        try {
          return await fetchAll();
        } catch (err) {
          // a longer range than usual was refused: the usual 30 days still sync
          if (!(err instanceof AmazonRequestError) || window.startDate === core.startDate) throw err;
          console.warn(`[amazon] brand ${brandId}: report from ${window.startDate} refused: ${err.logLine()}`);
          window = core;
          return fetchAll();
        }
      },
      { client: opts.client, now },
    );
    rowsIn = fold.rowsIn;
    if (groups.campaigns.size && !grouped.campaign.size && !grouped.adGroup.size) {
      // nothing in the grouped reports was ours: say what Amazon sent, so the matching can be put right
      console.warn(
        `[amazon] grouped reports for brand ${brandId}: ${grouped.rowsIn} rows, none matched its campaigns ` +
          `(${[...groups.campaigns.keys()].slice(0, 5).join(', ')}); some rows: ${[...grouped.unplaced].join('; ') || 'none'}`,
      );
    }
    const unsplit = unsplitRows(fold, grouped, groups);
    const olderDays = await checkAgainstStored(brandId, window, core, fold, grouped, unsplit);
    if (groups.campaigns.size) console.info(groupSummary(brandId, fold, grouped, unsplit));
    const counts = await db().transaction(async (tx) => {
      const c = await writeReport(tx, brandId, window, fold, unsplit, { from: core.startDate, olderDays });
      const done = new Date();
      await tx
        .update(syncRuns)
        .set({ status: 'ok', rowsIn, error: null, finishedAt: done })
        .where(eq(syncRuns.id, run.id));
      await tx
        .update(amazonConnections)
        .set({ lastSyncAt: done, lastGoodSyncAt: done, lastError: null, updatedAt: done })
        .where(eq(amazonConnections.brandId, brandId));
      // a brand that failed before is healthy again (a disconnect or expiry in the meantime stays as it is)
      await tx
        .update(amazonConnections)
        .set({ status: 'connected' })
        .where(and(eq(amazonConnections.brandId, brandId), eq(amazonConnections.status, 'failed')));
      // the money engine reworks this brand's statements for the synced days (queued only if this commits)
      await queueStatementRecompute({ brandId, from: window.startDate, to: window.endDate, runId: run.id, tx, now });
      return c;
    });
    return {
      status: 'ok',
      runId: run.id,
      message: `Synced ${rowsIn} rows from Amazon (${window.startDate} to ${window.endDate}).`,
      rowsIn,
      ...counts,
      retry: false,
    };
  } catch (err) {
    const f = describeFailure(err, brandId);
    // a revoked token was already recorded and alerted by tokens.ts; a disconnect needs no alert
    const quiet = f.kind === 'revoked' || f.kind === 'not-connected';
    const final = !f.retryable || opts.finalAttempt !== false;
    const alert = final && !quiet;
    await db().transaction(async (tx) => {
      const done = new Date();
      await tx
        .update(syncRuns)
        .set({ status: 'failed', rowsIn, error: f.message, finishedAt: done })
        .where(eq(syncRuns.id, run.id));
      await tx
        .update(amazonConnections)
        .set({ lastSyncAt: done, lastError: f.message, updatedAt: done })
        .where(eq(amazonConnections.brandId, brandId));
      if (alert) {
        await tx
          .update(amazonConnections)
          .set({ status: 'failed' })
          .where(
            and(eq(amazonConnections.brandId, brandId), inArray(amazonConnections.status, ['connected', 'failed'])),
          );
        await alertAmazonProblem(tx, {
          brandId,
          brandName: conn.brandName,
          kind: 'sync-failed',
          message: f.message,
          lastGoodSyncAt: conn.lastGoodSyncAt,
          now,
        });
      }
    });
    return { status: 'failed', runId: run.id, message: f.message, retry: f.retryable && !final, ...empty, rowsIn };
  }
}
