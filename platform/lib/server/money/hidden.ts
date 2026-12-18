/* AIC Creator Platform: sales and clicks on links Amazon hides.

   Amazon shows a link's own figures only once the link has 10 lifetime clicks. Until then the link reads zero, but its
   clicks and sales are in the creator's total, which the sync keeps in unsplit_daily_metrics. They are the creator's
   sales like any other, so their screens, their statements and the brand's figures all count them.

   Which link it was isn't known, only which links it could have been: Amazon still lists a hidden link, as zeros
   (link_daily_metrics.masked), on the days it was used. Those links' placements are `could`. Their rates are usually
   the same; when they differ the sale is paid at the lowest of them, and at the link's own rate once Amazon shows the
   link (the sync then moves the sale onto it, for as long as the day is in its 30-day window).

   Both the creator's screens (lib/data/creator.ts) and the statements (statements.ts) price these rows with
   hiddenRateBps(), so the two can't disagree. Rows Amazon reports for a campaign but for no creator are nobody's here:
   the brand and admin screens show them as not split. */
import 'server-only';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import { PLACEMENTS } from '@/db/schema';
import type { MoneySettings } from './config';
import type { Placement, Rates } from './rules';
import { uuidArray } from './sqlx';

export interface HiddenRow {
  creatorId: string;
  brandId: string;
  campaignId: string;
  day: string;
  clicks: number;
  orders: number;
  /** the sales base in cents, by the money settings */
  baseCents: number;
  /** the placements it could have come from; empty when the creator has no links in the campaign */
  could: Placement[];
}

/** One row per creator, campaign and day between two days (from null: since the start). */
export async function hiddenRows(
  q: Db | Tx,
  o: {
    from: string | null;
    to: string;
    base: MoneySettings['base'];
    brandIds?: string[];
    creatorIds?: string[];
    /** only days with sales (what a statement needs) */
    salesOnly?: boolean;
  },
): Promise<HiddenRow[]> {
  if (o.brandIds?.length === 0 || o.creatorIds?.length === 0) return [];
  const base = o.base === 'total' ? sql`u.total_sales_cents` : sql`u.sales_cents`;
  const orders = o.base === 'total' ? sql`u.total_purchases` : sql`u.purchases`;
  const rows = (await q.execute(sql`
    with h as (
      select u.creator_id, u.brand_id, u.campaign_id, u.day, sum(u.clicks)::int as clicks,
        sum(${orders})::int as orders, sum(${base})::text as base
      from unsplit_daily_metrics u
      where u.creator_id is not null and u.day <= ${o.to}::date
        ${o.from ? sql`and u.day >= ${o.from}::date` : sql``}
        ${o.brandIds ? sql`and u.brand_id = any(${uuidArray(o.brandIds)})` : sql``}
        ${o.creatorIds ? sql`and u.creator_id = any(${uuidArray(o.creatorIds)})` : sql``}
      group by 1, 2, 3, 4
      ${o.salesOnly ? sql`having sum(${base}) <> 0` : sql``}
    )
    select h.creator_id, h.brand_id, h.campaign_id, to_char(h.day, 'YYYY-MM-DD') as day, h.clicks, h.orders, h.base,
      coalesce(
        -- the links Amazon listed as hidden that day
        (select array_agg(distinct l.placement::text) from tracking_links l
          join link_daily_metrics m on m.link_id = l.id and m.day = h.day and m.masked
          where l.campaign_id = h.campaign_id and l.creator_id = h.creator_id),
        -- or the links it has never shown a click for
        (select array_agg(distinct l.placement::text) from tracking_links l
          where l.campaign_id = h.campaign_id and l.creator_id = h.creator_id
            and not exists (select 1 from link_daily_metrics m where m.link_id = l.id and m.clicks > 0)),
        -- or any of them
        (select array_agg(distinct l.placement::text) from tracking_links l
          where l.campaign_id = h.campaign_id and l.creator_id = h.creator_id),
        '{}'
      ) as could
    from h
    order by h.day, h.creator_id, h.campaign_id
  `)) as unknown as {
    creator_id: string;
    brand_id: string;
    campaign_id: string;
    day: string;
    clicks: number;
    orders: number;
    base: string;
    could: Placement[];
  }[];
  return rows.map((r) => ({
    creatorId: r.creator_id,
    brandId: r.brand_id,
    campaignId: r.campaign_id,
    day: r.day,
    clicks: Number(r.clicks),
    orders: Number(r.orders),
    baseCents: Number(r.base),
    could: r.could,
  }));
}

/** The rate a hidden link's sales are paid at: the lowest of the links it could have been. */
export function hiddenRateBps(rates: Rates, could: readonly Placement[]): number {
  return Math.min(...(could.length ? could : PLACEMENTS).map((p) => rates[p]));
}
