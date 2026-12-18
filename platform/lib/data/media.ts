/* AIC Creator Platform: queries behind the Media screens (/admin/media, /brand/media, a brand's campaign media,
   /creator/media) and the admin's "didn't post" count. Reads what the daily Meta sync stores (social_accounts,
   social_posts, social_post_days) and joins each creator's link sales for the same days, in the shape lib/media.ts
   sums and places.

   - The window: the 60 days to yesterday (the last day with figures), so a 30-day range has 30 days to compare with.
   - A post's views per day are the gains between the lifetime totals read on consecutive days; the first reading's
     total lands on its own day (or the posting day, if it was read before that).
   - A post counts for the brand of the campaign it was matched to. A post matched to no campaign counts for the
     creator's brand when they work with only one; otherwise it shows on the creator's own Media page only.
   - A creator shows for a brand while they're on one of its campaigns (or posted for it in the window) and have an
     Instagram account or Facebook Page connected.
   Who sees what: admins everything, a brand user only their brands, a creator only themselves. */
import 'server-only';
import { sql } from 'drizzle-orm';
import { cache } from 'react';
import { dayNames } from '@/lib/format';
import { addDays, rangeToday } from '@/lib/range';
import { db } from '@/lib/server/db';
import { getMoneySettings } from '@/lib/server/money/config';
import { findBrand } from '@/lib/server/team';
import { assertBrand, assertCreator, requireActor } from '@/lib/server/viewer';
import { IMAGES } from './source';
import {
  NO_THUMB,
  type MediaAccount,
  type MediaCreator,
  type MediaData,
  type MediaDetails,
  type MediaPlatform,
  type MediaPost,
} from '@/lib/media';

/** days held: the 60 days to yesterday */
const HELD = 60;

const ALT: Record<string, string> = {
  'products/product-amber-dropper.jpg': 'Amber glass dropper bottle of serum',
  'products/product-black-jar.jpg': 'Black jar of night cream',
  'products/product-frosted-jar.jpg': 'Frosted glass jar of moisturizer',
  'products/product-serum-gift-set.jpg': 'Serum gift set in its box',
  'products/product-capsule-bottle.jpg': 'Bottle of daily capsules',
  'footer/phone-tripod-living-room.jpg': 'Phone on a tripod in a living room, set up to film',
};

type Scope = { brandId?: string; creatorId?: string };

const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

/** a uuid[] literal for `= any(...)`: the ids come from our own queries, and each is checked before it's inlined */
function uuidArray(ids: string[]) {
  if (ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) {
    throw new Error('expected creator ids');
  }
  return sql.raw(`'{${ids.join(',')}}'::uuid[]`);
}

function window_(): { start: string; end: string; days: string[]; dates: string[] } {
  const end = rangeToday();
  const start = addDays(end, -(HELD - 1));
  const days = dayNames(HELD, new Date(start + 'T12:00:00'));
  const dates = days.map((d, i) => d + ', ' + addDays(start, i).slice(0, 4));
  return { start, end, days, dates };
}

function empty(): MediaData {
  const { start, days, dates } = window_();
  return { start, days, dates, brands: [], campaigns: [], creators: [], posts: [] };
}

/** whole days from `start` to `iso` */
const dayIndex = (start: string, iso: string) =>
  Math.round((Date.parse(iso + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86_400_000);

/** the posting day (YYYY-MM-DD) and time ("7:12 pm") in the platform's timezone */
function localDayTime(at: Date, timeZone: string): { day: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return {
    day: get('year') + '-' + get('month') + '-' + get('day'),
    time: get('hour') + ':' + get('minute') + ' ' + get('dayPeriod').toLowerCase(),
  };
}

type PairRow = {
  creator_id: string;
  brand_id: string;
  slug: string;
  name: string;
  handle: string | null;
  photo_key: string | null;
  brand_slug: string;
  brand_name: string;
  /** how many brands the creator works with in all (before any brand filter), for posts matched to no campaign */
  brand_count: number;
  accounts: { platform: MediaPlatform; name: string }[];
};

/** the creator and brand pairs the screens show, with each creator's connected accounts */
async function pairsFor(scope: Scope, from: string): Promise<PairRow[]> {
  return (await db().execute(sql`
    with pairs as (
      select cc.creator_id, ca.brand_id from campaign_creators cc join campaigns ca on ca.id = cc.campaign_id
      where cc.status = 'active'
      union
      select p.creator_id, ca.brand_id from social_posts p join campaigns ca on ca.id = p.campaign_id
      where p.posted_at >= ${from}::date
    ), counted as (
      select pr.creator_id, pr.brand_id, count(*) over (partition by pr.creator_id)::int as brand_count
      from pairs pr join brands b on b.id = pr.brand_id where b.archived_at is null
    )
    select c.creator_id, c.brand_id, cr.slug, cr.name, cr.handle, cr.photo_key, b.slug as brand_slug,
      b.name as brand_name, c.brand_count,
      (select json_agg(json_build_object('platform', a.platform, 'name', a.name) order by a.platform desc, a.name)
        from social_accounts a where a.creator_id = c.creator_id and a.active) as accounts
    from counted c join creators cr on cr.id = c.creator_id join brands b on b.id = c.brand_id
    -- (active or not: what a disconnected account posted, and its past figures, stay)
    where exists (select 1 from social_accounts a where a.creator_id = c.creator_id)
      ${scope.brandId ? sql`and c.brand_id = ${scope.brandId}` : sql``}
      ${scope.creatorId ? sql`and c.creator_id = ${scope.creatorId}` : sql``}
    order by b.name, cr.name`)) as unknown as PairRow[];
}

type PostRow = {
  id: string;
  creator_id: string;
  platform: MediaPlatform;
  account: string;
  caption: string;
  permalink: string | null;
  thumbnail_url: string | null;
  posted_at: string | Date;
  length_sec: number | null;
  campaign: string | null;
  campaign_brand_id: string | null;
  /** the post's summary: the first day read, and lifetime views on each day from it */
  days_from: string | null;
  daily_views: (string | number)[] | null;
  views: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  avg_watch_ms: number | null;
};

/** the creators' posts in the window with their summaries (one row per post: lib/server/meta/summary.ts) */
async function postsFor(creatorIds: string[], from: string): Promise<PostRow[]> {
  if (!creatorIds.length) return [];
  return (await db().execute(sql`
    select p.id, p.creator_id, p.platform, a.name as account, p.caption, p.permalink, p.thumbnail_url, p.posted_at,
      p.length_sec, ca.name as campaign, ca.brand_id as campaign_brand_id, p.days_from::text as days_from,
      p.daily_views, p.views, p.reach, p.likes, p.comments, p.shares, p.saves, p.avg_watch_ms
    from social_posts p
    join social_accounts a on a.id = p.account_id
    left join campaigns ca on ca.id = p.campaign_id
    where p.creator_id = any(${uuidArray(creatorIds)})
      and p.posted_at >= ${from}::date - interval '1 day'
    order by p.posted_at desc`)) as unknown as PostRow[];
}

/** link sales per creator, brand and day in the window, in cents */
async function salesFor(
  creatorIds: string[],
  start: string,
  end: string,
): Promise<{ creator_id: string; brand_id: string; day: string; cents: string | number }[]> {
  if (!creatorIds.length) return [];
  return (await db().execute(sql`
    select d.creator_id, d.brand_id, d.day::text as day, sum(d.sales_cents)::bigint as cents
    from all_daily_metrics d
    where d.creator_id = any(${uuidArray(creatorIds)})
      and d.day between ${start}::date and ${end}::date
    group by d.creator_id, d.brand_id, d.day`)) as unknown as {
    creator_id: string;
    brand_id: string;
    day: string;
    cents: string | number;
  }[];
}

function altFor(thumb: string, name: string, brandName: string): string {
  if (thumb.startsWith('creators/')) return name + ' filming for ' + brandName;
  if (/^https:\/\//.test(thumb)) return 'Video by ' + name;
  return ALT[thumb] ?? 'Video by ' + name;
}

/** Build the screens' data for a scope. `forCreator`: the creator's own page, which keeps posts matched to no
    campaign even when the creator works with several brands (under the first of them). */
const build = cache(async (brandId: string, creatorId: string, forCreator: boolean): Promise<MediaData> => {
  const scope: Scope = { brandId: brandId || undefined, creatorId: creatorId || undefined };
  const { start, end, days, dates } = window_();
  const [settings, pairs] = await Promise.all([getMoneySettings(), pairsFor(scope, start)]);
  if (!pairs.length) return { start, days, dates, brands: [], campaigns: [], creators: [], posts: [] };

  const ids = [...new Set(pairs.map((p) => p.creator_id))];
  const [postRows, saleRows] = await Promise.all([postsFor(ids, start), salesFor(ids, start, end)]);

  const pairKey = (creatorId: string, brandId: string) => creatorId + '|' + brandId;
  const byPair = new Map(pairs.map((p) => [pairKey(p.creator_id, p.brand_id), p]));
  const firstPair = new Map<string, PairRow>();
  for (const p of pairs) if (!firstPair.has(p.creator_id)) firstPair.set(p.creator_id, p);
  const mediaKey = (p: PairRow) => p.slug + '@' + p.brand_slug;

  const creators: MediaCreator[] = pairs.map((p) => {
    const accounts: MediaAccount[] = (p.accounts ?? []).map((a) => ({ platform: a.platform, handle: a.name }));
    const ig = accounts.find((a) => a.platform === 'instagram');
    return {
      key: mediaKey(p),
      id: p.slug,
      name: p.name,
      handle: p.handle ? '@' + p.handle.replace(/^@/, '') : (ig?.handle ?? ''),
      // a photo from the image set; an uploaded photo the avatar can't place shows initials instead
      img: p.photo_key && IMAGES[p.photo_key] ? p.photo_key : undefined,
      brandId: p.brand_slug,
      brandName: p.brand_name,
      accounts,
      sales: new Array<number>(HELD).fill(0),
    };
  });
  const creatorByKey = new Map(creators.map((c) => [c.key, c]));
  for (const s of saleRows) {
    const pair = byPair.get(pairKey(s.creator_id, s.brand_id));
    const i = dayIndex(start, s.day);
    if (!pair || i < 0 || i >= HELD) continue;
    creatorByKey.get(mediaKey(pair))!.sales[i] = Number(s.cents) / 100;
  }

  const posts: MediaPost[] = [];
  const usedCampaigns = new Map<string, { name: string; brandId: string }>();
  for (const r of postRows) {
    // the brand the post counts for
    let pair = r.campaign_brand_id ? byPair.get(pairKey(r.creator_id, r.campaign_brand_id)) : undefined;
    if (!pair && !r.campaign_brand_id) {
      const only = firstPair.get(r.creator_id);
      if (only && (only.brand_count === 1 || forCreator)) pair = only;
    }
    if (!pair) continue;
    const at = r.posted_at instanceof Date ? r.posted_at : new Date(r.posted_at);
    const local = localDayTime(at, settings.timezone);
    const day = dayIndex(start, local.day);
    if (day < 0 || day >= HELD) continue;
    const views = new Array<number>(HELD - day).fill(0);
    // each day's gain on the day before; the first reading's total lands on its own day (or the posting day), and
    // readings after the window's last day wait for the window to move
    if (r.days_from && r.daily_views) {
      const first = dayIndex(start, r.days_from);
      let before = 0;
      r.daily_views.forEach((v, k) => {
        const total = Number(v);
        const at = first + k;
        if (at > HELD - 1) return;
        const i = Math.max(at, day) - day;
        if (i < views.length) views[i] += Math.max(total - before, 0);
        before = Math.max(before, total);
      });
    }
    const total = Number(r.views ?? 0);
    const rate = (n: number | null) => (total > 0 ? Number(n ?? 0) / total : 0);
    const thumb = r.thumbnail_url || NO_THUMB;
    const campaign = r.campaign ?? '';
    if (campaign) usedCampaigns.set(pair.brand_slug + '|' + campaign, { name: campaign, brandId: pair.brand_slug });
    posts.push({
      id: r.id,
      creatorKey: mediaKey(pair),
      brandId: pair.brand_slug,
      campaign,
      platform: r.platform,
      account: r.account,
      caption: r.caption,
      thumb,
      thumbAlt: altFor(thumb, pair.name, pair.brand_name),
      day,
      time: local.time,
      views,
      reachRate: rate(r.reach),
      likeRate: rate(r.likes),
      commentRate: rate(r.comments),
      shareRate: rate(r.shares),
      saveRate: rate(r.saves),
      watch: Math.round(Number(r.avg_watch_ms ?? 0) / 1000),
      length: r.length_sec ?? 0,
      url: r.permalink ?? '',
    });
  }
  posts.sort((a, b) => b.day - a.day);

  const brands = [...new Map(pairs.map((p) => [p.brand_slug, { id: p.brand_slug, name: p.brand_name }])).values()];
  const campaigns = [...usedCampaigns.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { start, days, dates, brands, campaigns, creators, posts };
});

/** Every post, creator and day held for one brand (its id or slug), or for every brand when brandId is left out
    (admins only). */
export async function getMediaData(brandId?: string): Promise<MediaData> {
  if (!brandId) {
    await requireActor('admin');
    return build('', '', false);
  }
  const v = await requireActor('admin', 'brand');
  const b = await findBrand(brandId);
  if (!b) return empty();
  assertBrand(v, b.id);
  return build(b.id, '', false);
}

/** Creators (per brand) with an account connected and no post for that brand in the last `days` days (7: "didn't
    post this week"), for one brand or all. One query, so the admin overview stays quick at 2,000 creators. */
export async function countDidntPost(brandId?: string, days = 7): Promise<number> {
  let scopeBrand: string | null = null;
  if (!brandId) await requireActor('admin');
  else {
    const v = await requireActor('admin', 'brand');
    const b = await findBrand(brandId);
    if (!b) return 0;
    assertBrand(v, b.id);
    scopeBrand = b.id;
  }
  const from = addDays(rangeToday(), -(days - 1));
  const [row] = (await db().execute(sql`
    with pairs as (
      select distinct cc.creator_id, ca.brand_id from campaign_creators cc join campaigns ca on ca.id = cc.campaign_id
      join brands b on b.id = ca.brand_id
      where cc.status = 'active' and b.archived_at is null
    ), counted as (
      select creator_id, brand_id, count(*) over (partition by creator_id) as brand_count from pairs
    )
    select count(*)::int as n from counted c
    where exists (select 1 from social_accounts a where a.creator_id = c.creator_id and a.active)
      ${scopeBrand ? sql`and c.brand_id = ${scopeBrand}` : sql``}
      and not exists (
        select 1 from social_posts p left join campaigns pc on pc.id = p.campaign_id
        where p.creator_id = c.creator_id and p.posted_at >= ${from}::date
          and (pc.brand_id = c.brand_id or (p.campaign_id is null and c.brand_count = 1))
      )`)) as unknown as { n: number }[];
  return row?.n ?? 0;
}

/** One creator's own posts and accounts, across every brand they post for (Creator > Media, and the admin's view
    of a creator). `creatorRef` is the creator's id or slug; empty answers nothing. */
export async function getCreatorMediaData(creatorRef: string): Promise<MediaData> {
  if (!creatorRef) return empty();
  const v = await requireActor('admin', 'creator');
  const [c] = (await db().execute(
    isUuid(creatorRef)
      ? sql`select id from creators where id = ${creatorRef} limit 1`
      : sql`select id from creators where slug = ${creatorRef} limit 1`,
  )) as unknown as { id: string }[];
  if (!c) return empty();
  assertCreator(v, c.id);
  return build('', c.id, true);
}

/** past this many posts in the window, admin Media shows one brand at a time (all brands would be too much to send) */
const ADMIN_ALL_MAX = 6000;

/** Admin > Media: every brand while the set is small enough to send; otherwise one brand at a time (the one asked
    for, else the brand with the most posts), with the brands to choose from. */
export async function getAdminMediaData(
  brandRef?: string,
): Promise<{ data: MediaData; pick: { current: string; brands: { id: string; name: string }[] } | null }> {
  await requireActor('admin');
  const { start } = window_();
  const counts = (await db().execute(sql`
    select b.id, b.slug, b.name, count(p.id)::int as posts
    from brands b
    left join campaigns ca on ca.brand_id = b.id
    left join social_posts p on p.campaign_id = ca.id and p.posted_at >= ${start}::date
    where b.archived_at is null
    group by b.id, b.slug, b.name
    order by b.name`)) as unknown as { id: string; slug: string; name: string; posts: number }[];
  const total = counts.reduce((n, b) => n + b.posts, 0);
  if (total <= ADMIN_ALL_MAX && !brandRef) return { data: await build('', '', false), pick: null };
  const chosen =
    counts.find((b) => b.slug === brandRef || b.id === brandRef) ?? [...counts].sort((a, b) => b.posts - a.posts)[0];
  const brands = counts.map((b) => ({ id: b.slug, name: b.name }));
  if (!chosen) return { data: empty(), pick: null };
  return {
    data: await build(chosen.id, '', false),
    pick: total <= ADMIN_ALL_MAX ? null : { current: chosen.slug, brands },
  };
}

/** The words and pictures of the posts on screen (a packed set sends only their numbers). Only posts the viewer may
    see: admins any, a brand user their brands' creators' posts, a creator their own. At most 60 at a time. */
export async function mediaDetails(ids: string[]): Promise<Record<string, MediaDetails>> {
  const v = await requireActor('admin', 'brand', 'creator');
  const want = [...new Set(ids)].filter((id) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
  );
  if (!want.length) return {};
  if (want.length > 60) want.length = 60;
  const scope =
    v.role === 'admin'
      ? sql``
      : v.role === 'creator'
        ? sql`and p.creator_id = ${v.creatorId ?? '00000000-0000-0000-0000-000000000000'}`
        : v.brandIds.length
          ? sql`and exists (select 1 from campaign_creators cc join campaigns c2 on c2.id = cc.campaign_id
              where cc.creator_id = p.creator_id and c2.brand_id = any(${uuidArray(v.brandIds)}))
              and (p.campaign_id is null or ca.brand_id = any(${uuidArray(v.brandIds)}))`
          : sql`and false`;
  const rows = (await db().execute(sql`
    select p.id, a.name as account, p.caption, p.thumbnail_url, p.posted_at, p.permalink, cr.name as creator,
      coalesce(b.name, '') as brand, p.views, p.reach, p.shares, p.saves
    from social_posts p
    join social_accounts a on a.id = p.account_id
    join creators cr on cr.id = p.creator_id
    left join campaigns ca on ca.id = p.campaign_id
    left join brands b on b.id = ca.brand_id
    where p.id = any(${uuidArray(want)}) ${scope}`)) as unknown as {
    id: string;
    account: string;
    caption: string;
    thumbnail_url: string | null;
    posted_at: string | Date;
    permalink: string | null;
    creator: string;
    brand: string;
    views: number | null;
    reach: number | null;
    shares: number | null;
    saves: number | null;
  }[];
  const settings = await getMoneySettings();
  const out: Record<string, MediaDetails> = {};
  for (const r of rows) {
    const total = Number(r.views ?? 0);
    const rate = (n: number | null) => Math.round((total > 0 ? Number(n ?? 0) / total : 0) * 1e5) / 1e5;
    const thumb = r.thumbnail_url || NO_THUMB;
    out[r.id] = {
      account: r.account,
      caption: r.caption,
      thumb,
      thumbAlt: altFor(thumb, r.creator, r.brand),
      time: localDayTime(r.posted_at instanceof Date ? r.posted_at : new Date(r.posted_at), settings.timezone).time,
      reachRate: rate(r.reach),
      shareRate: rate(r.shares),
      saveRate: rate(r.saves),
      url: r.permalink ?? '',
    };
  }
  return out;
}

/** How many creators have a new Instagram or Facebook connection whose first read hasn't finished (the sync runs
    every few minutes): the Media and Accounts screens say "reading your posts" until it has. Daily re-reads don't
    count, so the notice shows only after a connect. A creator sees their own; a brand its creators; admins all. */
export async function metaFirstReads(scope: { creatorId?: string; brandId?: string } = {}): Promise<number> {
  const v = await requireActor('admin', 'brand', 'creator');
  let where = sql``;
  if (v.role === 'creator') where = sql`and l.creator_id = ${v.creatorId ?? '00000000-0000-0000-0000-000000000000'}`;
  else if (scope.creatorId) where = sql`and l.creator_id = ${scope.creatorId}`;
  if (v.role === 'brand' || scope.brandId) {
    const b = scope.brandId ? await findBrand(scope.brandId) : null;
    const brandId = b?.id ?? (v.role === 'brand' ? v.brandIds[0] : null);
    if (!brandId) return 0;
    assertBrand(v, brandId);
    where = sql`${where} and exists (select 1 from campaign_creators cc join campaigns ca on ca.id = cc.campaign_id
      where cc.creator_id = l.creator_id and ca.brand_id = ${brandId} and cc.status = 'active')`;
  }
  const [r] = (await db().execute(sql`
    select count(distinct l.creator_id)::int as n from meta_logins l
    where l.status = 'connected' ${where}
      and (l.last_read_at is null or exists (
        select 1 from jobs j where j.kind = 'meta.sync' and j.status in ('queued', 'running')
          and j.payload->>'loginId' = l.id::text and j.payload->>'trigger' = 'connect'))`)) as unknown as {
    n: number;
  }[];
  return r?.n ?? 0;
}
