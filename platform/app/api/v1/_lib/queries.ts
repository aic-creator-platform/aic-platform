/* AIC Creator Platform: the brand API's reads. Every query takes the key's brand id and filters on it in SQL, so a
   key for one brand can never read another brand's rows, whatever ids a caller sends. Lists page by keyset (the
   last row's sort values in an opaque cursor), so a page never skips or repeats a row when new ones are added.
   Creators are shown by name, handle and status only: no emails or payout details. */
import 'server-only';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/lib/server/db';
import { reportClock } from '@/lib/server/reports/data';
import { addDays, daysBetween, isRealDay } from '@/lib/server/reports/periods';
import { ApiError, decodeCursor, encodeCursor, pageParams, parseQuery, uuidParam } from './http';

export const MAX_RANGE_DAYS = 400;
const PLACEMENTS = ['manychat', 'manychat-growth', 'link-in-bio', 'facebook-bio-button'] as const;

/** created_at as text with microseconds, so a cursor matches the row exactly */
const TS = (col: SQL) => sql`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

function page<T extends { cursorTs: string; id: string }>(rows: T[], limit: number) {
  const more = rows.length > limit;
  const items = more ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: more && last ? encodeCursor([last.cursorTs, last.id]) : null,
  };
}

function after(cursor: string | undefined, ts: SQL, id: SQL): SQL {
  const c = decodeCursor(cursor, 2);
  if (!c) return sql``;
  if (!uuidParam.safeParse(c[1]).success || !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(c[0]))
    throw new ApiError(400, 'invalid_request', 'cursor: is not a cursor this API gave out');
  return sql`and (${ts}, ${id}) > (${c[0]}::timestamptz, ${c[1]}::uuid)`;
}

/* ---- campaigns ---- */

const campaignsQuery = z.object({
  ...pageParams,
  status: z.enum(['draft', 'active', 'archived'], { error: 'must be draft, active or archived' }).optional(),
});

export async function listCampaigns(brandId: string, query: Record<string, string>) {
  const q = parseQuery(campaignsQuery, query);
  const rows = (await db().execute(sql`
    select c.id, c.slug, c.name, c.status::text as status, c.product_name as "productName", c.product_asin as "productAsin",
      c.product_url as "productUrl", c.product_line as "productLine", c.starts_on::text as "startsOn", c.ends_on::text as "endsOn",
      ${TS(sql`c.created_at`)} as "cursorTs"
    from campaigns c
    where c.brand_id = ${brandId} ${q.status ? sql`and c.status = ${q.status}` : sql``}
      ${after(q.cursor, sql`c.created_at`, sql`c.id`)}
    order by c.created_at, c.id
    limit ${q.limit + 1}`)) as unknown as {
    id: string;
    slug: string;
    name: string;
    status: string;
    productName: string;
    productAsin: string | null;
    productUrl: string | null;
    productLine: string | null;
    startsOn: string;
    endsOn: string | null;
    cursorTs: string;
  }[];
  const { items, nextCursor } = page(rows, q.limit);
  return {
    data: items.map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      status: c.status,
      product: { name: c.productName, asin: c.productAsin, url: c.productUrl, line: c.productLine },
      startsOn: c.startsOn,
      endsOn: c.endsOn,
      createdAt: c.cursorTs,
    })),
    nextCursor,
  };
}

/* ---- creators (those on the brand's campaigns) ---- */

const creatorsQuery = z.object({ ...pageParams, campaign_id: uuidParam.optional() });

export async function listCreators(brandId: string, query: Record<string, string>) {
  const q = parseQuery(creatorsQuery, query);
  const rows = (await db().execute(sql`
    select cr.id, cr.slug, cr.name, cr.handle, cr.status::text as status,
      coalesce((select array_agg(cp.placement::text order by cp.placement) from creator_placements cp where cp.creator_id = cr.id), '{}') as placements,
      (select coalesce(json_agg(json_build_object('campaignId', cc.campaign_id, 'status', cc.status, 'joinedAt', cc.joined_at) order by cc.created_at), '[]'::json)
        from campaign_creators cc join campaigns c on c.id = cc.campaign_id
        where cc.creator_id = cr.id and c.brand_id = ${brandId}) as campaigns,
      ${TS(sql`cr.created_at`)} as "cursorTs"
    from creators cr
    where exists (
      select 1 from campaign_creators cc join campaigns c on c.id = cc.campaign_id
      where cc.creator_id = cr.id and c.brand_id = ${brandId} ${q.campaign_id ? sql`and c.id = ${q.campaign_id}` : sql``})
      ${after(q.cursor, sql`cr.created_at`, sql`cr.id`)}
    order by cr.created_at, cr.id
    limit ${q.limit + 1}`)) as unknown as {
    id: string;
    slug: string;
    name: string;
    handle: string | null;
    status: string;
    placements: string[];
    campaigns: { campaignId: string; status: string; joinedAt: string | null }[];
    cursorTs: string;
  }[];
  const { items, nextCursor } = page(rows, q.limit);
  return { data: items.map(({ cursorTs, ...c }) => ({ ...c, createdAt: cursorTs })), nextCursor };
}

/* ---- tracking links ---- */

const linksQuery = z.object({
  ...pageParams,
  campaign_id: uuidParam.optional(),
  creator_id: uuidParam.optional(),
  active: z.enum(['true', 'false'], { error: 'must be true or false' }).optional(),
});

export async function listLinks(brandId: string, query: Record<string, string>) {
  const q = parseQuery(linksQuery, query);
  const rows = (await db().execute(sql`
    select l.id, l.campaign_id as "campaignId", l.creator_id as "creatorId", l.placement::text as placement, l.url,
      l.source::text as source, ${TS(sql`l.ended_at`)} as "endedAt", ${TS(sql`l.created_at`)} as "cursorTs"
    from tracking_links l
    where l.brand_id = ${brandId}
      ${q.campaign_id ? sql`and l.campaign_id = ${q.campaign_id}` : sql``}
      ${q.creator_id ? sql`and l.creator_id = ${q.creator_id}` : sql``}
      ${q.active === 'true' ? sql`and l.ended_at is null` : q.active === 'false' ? sql`and l.ended_at is not null` : sql``}
      ${after(q.cursor, sql`l.created_at`, sql`l.id`)}
    order by l.created_at, l.id
    limit ${q.limit + 1}`)) as unknown as {
    id: string;
    campaignId: string;
    creatorId: string;
    placement: string;
    url: string;
    source: string;
    endedAt: string | null;
    cursorTs: string;
  }[];
  const { items, nextCursor } = page(rows, q.limit);
  return {
    data: items.map(({ cursorTs, ...l }) => ({ ...l, active: !l.endedAt, createdAt: cursorTs })),
    nextCursor,
  };
}

/* ---- metrics ---- */

const day = () =>
  z.string({ error: 'must be a date like 2026-11-01' }).refine(isRealDay, 'must be a date like 2026-11-01');

const metricsQuery = z.object({
  from: day().optional(),
  to: day().optional(),
  group: z
    .enum(['day', 'creator', 'placement', 'campaign'], { error: 'must be day, creator, placement or campaign' })
    .default('day'),
  campaign_id: uuidParam.optional(),
  creator_id: uuidParam.optional(),
  placement: z
    .enum(PLACEMENTS, { error: 'must be manychat, manychat-growth, link-in-bio or facebook-bio-button' })
    .optional(),
  limit: z.coerce
    .number({ error: 'must be a whole number from 1 to 500' })
    .int('must be a whole number from 1 to 500')
    .min(1, 'must be a whole number from 1 to 500')
    .max(500, 'must be a whole number from 1 to 500')
    .default(100),
  cursor: pageParams.cursor,
});

/** the key of the row that belongs to no one creator or placement; sorts after every id and placement name */
const UNSPLIT = 'unsplit';
const GROUP_KEY: Record<string, SQL> = {
  day: sql`m.day::text`,
  creator: sql`coalesce(m.creator_id::text, ${UNSPLIT}::text)`,
  placement: sql`coalesce(m.placement::text, ${UNSPLIT}::text)`,
  campaign: sql`m.campaign_id::text`,
};

/** A brand's figures, the same ones its dashboard shows: links plus what Amazon reports for a creator or campaign but
    not for one link (it hides a link's own figures until the link has 10 clicks). Split by placement or creator, that
    part is its own row, with a null placement or creator, so the rows add up to the total. */
export async function getMetrics(brandId: string, query: Record<string, string>) {
  const q = parseQuery(metricsQuery, query);
  const clock = await reportClock();
  const to = q.to ?? addDays(clock.today, -1);
  const from = q.from ?? addDays(to, -29);
  if (from > to) throw new ApiError(400, 'invalid_request', 'from: must be on or before to');
  if (daysBetween(from, to) + 1 > MAX_RANGE_DAYS)
    throw new ApiError(400, 'invalid_request', `to: the range can cover at most ${MAX_RANGE_DAYS} days`);
  const c = decodeCursor(q.cursor, 1);
  if (c && c[0].length > 64) throw new ApiError(400, 'invalid_request', 'cursor: is not a cursor this API gave out');
  const key = GROUP_KEY[q.group];
  const rows = (await db().execute(sql`
    select * from (
      select ${key} as k,
        coalesce(sum(m.clicks), 0)::bigint as clicks,
        coalesce(sum(m.detail_page_views), 0)::bigint as dpv,
        coalesce(sum(m.add_to_carts), 0)::bigint as atc,
        coalesce(sum(m.purchases), 0)::bigint as purchases,
        coalesce(sum(m.units_sold), 0)::bigint as units,
        coalesce(sum(m.sales_cents), 0)::bigint as sales,
        coalesce(sum(m.total_sales_cents), 0)::bigint as total_sales,
        coalesce(sum(case when m.day <= ${clock.lastFinal}::date then m.sales_cents else 0 end), 0)::bigint as final_sales
      from all_daily_metrics m
      where m.brand_id = ${brandId} and m.day between ${from}::date and ${to}::date
        ${q.campaign_id ? sql`and m.campaign_id = ${q.campaign_id}` : sql``}
        ${q.creator_id ? sql`and m.creator_id = ${q.creator_id}` : sql``}
        ${q.placement ? sql`and m.placement = ${q.placement}` : sql``}
      group by 1
    ) g
    where ${c ? sql`g.k > ${c[0]}` : sql`true`}
    order by g.k
    limit ${q.limit + 1}`)) as unknown as Record<string, string>[];
  const more = rows.length > q.limit;
  const items = more ? rows.slice(0, q.limit) : rows;

  // names for the creator and campaign groups, from the brand's own rows only
  const names = new Map<string, string>();
  const ids = items.map((r) => r.k);
  if (ids.length && (q.group === 'creator' || q.group === 'campaign')) {
    const found = (await db().execute(
      q.group === 'creator'
        ? sql`select cr.id::text as id, cr.name from creators cr where cr.id::text in (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`
        : sql`select c.id::text as id, c.name from campaigns c where c.brand_id = ${brandId} and c.id::text in (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`,
    )) as unknown as { id: string; name: string }[];
    for (const f of found) names.set(f.id, f.name);
  }
  const n = (v: string) => Number(v) || 0;
  const data = items.map((r) => {
    const sales = n(r.sales);
    const final = n(r.final_sales);
    const keyFields =
      q.group === 'day'
        ? { day: r.k }
        : q.group === 'placement'
          ? { placement: r.k === UNSPLIT ? null : r.k }
          : q.group === 'creator'
            ? { creatorId: r.k === UNSPLIT ? null : r.k, creatorName: names.get(r.k) ?? null }
            : { campaignId: r.k, campaignName: names.get(r.k) ?? null };
    return {
      ...keyFields,
      clicks: n(r.clicks),
      detailPageViews: n(r.dpv),
      addToCarts: n(r.atc),
      purchases: n(r.purchases),
      unitsSold: n(r.units),
      salesCents: sales,
      finalSalesCents: final,
      settlingSalesCents: sales - final,
      totalSalesCents: n(r.total_sales),
    };
  });
  const currency = (await db().execute(
    sql`select currency_code as c from amazon_connections where brand_id = ${brandId} limit 1`,
  )) as unknown as { c: string | null }[];
  return {
    data,
    nextCursor: more && items.length ? encodeCursor([items[items.length - 1].k]) : null,
    meta: {
      from,
      to,
      group: q.group,
      currency: currency[0]?.c ?? 'USD',
      /** the last day whose 14-day window has closed: sales on or before it are final */
      finalThrough: clock.lastFinal,
    },
  };
}
