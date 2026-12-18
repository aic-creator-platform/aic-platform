/* AIC Creator Platform: the CSV exports on the Reports screens, from the stored figures for the dates chosen. Each
   export is a header row and one row per day, creator, placement, link or statement. Figures are those the screens
   show: links plus what Amazon reports only as a campaign or creator total (all_daily_metrics), with today left out
   (still coming in) and each day final once its 14-day window has closed. Money is in dollars, two places.

   `brandId` is one brand, or null for every brand (admins only: the caller checks who may ask for what). */
import 'server-only';
import { sql, type SQL } from 'drizzle-orm';
import { db } from './db';
import { HIDDEN_LINKS_NAME } from '@/lib/placements';
import { PLACEMENT_NAME } from './display';
import { STATUS_LABEL } from './money/export';
import type { PlacementKind } from '@/lib/types';

export const EXPORTS = [
  'sales-by-day',
  'sales-by-creator',
  'sales-by-placement',
  'tracking-links',
  'statements',
] as const;
export type ExportKind = (typeof EXPORTS)[number];
export type CsvRows = (string | number)[][];

/** the longest range an export covers */
export const MAX_EXPORT_DAYS = 800;

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const at = (d: string) => Date.parse(d + 'T00:00:00Z');
const addDays = (d: string, n: number) => iso(at(d) + n * DAY);
const num = (v: unknown) => Number(v ?? 0) || 0;
const dollars = (cents: unknown) => Math.round(num(cents)) / 100;

export interface ExportQuery {
  kind: ExportKind;
  brandId: string | null;
  from: string;
  to: string;
  /** today (UTC); passed in tests */
  today?: string;
}

/** the export's rows, header first */
export async function exportRows(q: ExportQuery): Promise<CsvRows> {
  const today = q.today ?? iso(Date.now());
  // the last final day: a day is final once its 14-day window has closed (day + 14 < today)
  const cut = addDays(today, -15);
  const to = q.to < today ? q.to : addDays(today, -1);
  const brand = (col: SQL) => (q.brandId ? sql`and ${col} = ${q.brandId}` : sql``);
  const run = async (query: SQL) => (await db().execute(query)) as unknown as Record<string, unknown>[];

  switch (q.kind) {
    case 'sales-by-day': {
      const rows = await run(sql`
        select to_char(m.day, 'YYYY-MM-DD') as day, sum(m.clicks)::bigint as clicks,
          sum(m.detail_page_views)::bigint as dpv, sum(m.add_to_carts)::bigint as atc,
          sum(m.purchases)::bigint as purchases, sum(m.units_sold)::bigint as units, sum(m.sales_cents)::bigint as sales
        from all_daily_metrics m
        where m.day between ${q.from}::date and ${to}::date ${brand(sql`m.brand_id`)}
        group by m.day`);
      const by = new Map(rows.map((r) => [String(r.day), r]));
      const out: CsvRows = [
        ['Date', 'Clicks', 'Detail page views', 'Add to carts', 'Purchases', 'Units sold', 'Sales', 'Status'],
      ];
      for (let d = q.from; d <= to; d = addDays(d, 1)) {
        const r = by.get(d);
        out.push([
          d,
          num(r?.clicks),
          num(r?.dpv),
          num(r?.atc),
          num(r?.purchases),
          num(r?.units),
          dollars(r?.sales),
          d <= cut ? 'Final' : 'Settling',
        ]);
      }
      return out;
    }

    case 'sales-by-creator': {
      const rows = await run(sql`
        select coalesce(cr.name, 'Not split by creator') as creator, coalesce(cr.handle, '') as handle,
          coalesce(string_agg(distinct ca.name, ', '), '') as campaigns,
          ${q.brandId ? sql`''` : sql`coalesce(string_agg(distinct b.name, ', '), '')`} as brands,
          sum(m.clicks)::bigint as clicks, sum(m.purchases)::bigint as purchases,
          coalesce(sum(m.sales_cents) filter (where m.day <= ${cut}::date), 0)::bigint as final,
          coalesce(sum(m.sales_cents) filter (where m.day > ${cut}::date), 0)::bigint as settling
        from all_daily_metrics m
        left join creators cr on cr.id = m.creator_id
        join campaigns ca on ca.id = m.campaign_id
        join brands b on b.id = m.brand_id
        where m.day between ${q.from}::date and ${to}::date ${brand(sql`m.brand_id`)}
        group by cr.id, cr.name, cr.handle
        order by (cr.id is null), sum(m.sales_cents) desc, cr.name`);
      const head = ['Creator', 'Handle', ...(q.brandId ? [] : ['Brands']), 'Campaigns', 'Clicks', 'Purchases'];
      return [
        [...head, 'Final sales', 'Settling sales'],
        ...rows.map((r) => [
          String(r.creator),
          r.handle ? '@' + String(r.handle).replace(/^@/, '') : '',
          ...(q.brandId ? [] : [String(r.brands)]),
          String(r.campaigns),
          num(r.clicks),
          num(r.purchases),
          dollars(r.final),
          dollars(r.settling),
        ]),
      ];
    }

    case 'sales-by-placement': {
      const rows = await run(sql`
        select m.placement::text as placement, sum(m.clicks)::bigint as clicks,
          sum(m.detail_page_views)::bigint as dpv, sum(m.add_to_carts)::bigint as atc,
          sum(m.purchases)::bigint as purchases, sum(m.units_sold)::bigint as units,
          coalesce(sum(m.sales_cents) filter (where m.day <= ${cut}::date), 0)::bigint as final,
          coalesce(sum(m.sales_cents) filter (where m.day > ${cut}::date), 0)::bigint as settling
        from all_daily_metrics m
        where m.day between ${q.from}::date and ${to}::date ${brand(sql`m.brand_id`)}
        group by m.placement
        order by m.placement nulls last`);
      return [
        [
          'Placement',
          'Clicks',
          'Detail page views',
          'Add to carts',
          'Purchases',
          'Units sold',
          'Final sales',
          'Settling sales',
        ],
        ...rows.map((r) => [
          r.placement ? PLACEMENT_NAME[r.placement as PlacementKind] : HIDDEN_LINKS_NAME,
          num(r.clicks),
          num(r.dpv),
          num(r.atc),
          num(r.purchases),
          num(r.units),
          dollars(r.final),
          dollars(r.settling),
        ]),
      ];
    }

    case 'tracking-links': {
      const rows = await run(sql`
        select cr.name as creator, b.name as brand, ca.name as campaign, l.placement::text as placement, l.url,
          to_char(l.created_at, 'YYYY-MM-DD') as created, l.ended_at is not null as ended,
          coalesce(sum(m.clicks), 0)::bigint as clicks, coalesce(sum(m.purchases), 0)::bigint as purchases,
          coalesce(sum(m.sales_cents) filter (where m.day <= ${cut}::date), 0)::bigint as final,
          coalesce(sum(m.sales_cents) filter (where m.day > ${cut}::date), 0)::bigint as settling
        from tracking_links l
        join creators cr on cr.id = l.creator_id
        join campaigns ca on ca.id = l.campaign_id
        join brands b on b.id = l.brand_id
        left join link_daily_metrics m on m.link_id = l.id and m.day between ${q.from}::date and ${to}::date
        where true ${brand(sql`l.brand_id`)}
        group by l.id, cr.name, b.name, ca.name
        order by b.name, cr.name, ca.name, l.placement`);
      return [
        [
          'Creator',
          ...(q.brandId ? [] : ['Brand']),
          'Campaign',
          'Placement',
          'Link',
          'Clicks',
          'Purchases',
          'Final sales',
          'Settling sales',
          'Created',
          'Status',
        ],
        ...rows.map((r) => [
          String(r.creator),
          ...(q.brandId ? [] : [String(r.brand)]),
          String(r.campaign),
          PLACEMENT_NAME[r.placement as PlacementKind],
          String(r.url),
          num(r.clicks),
          num(r.purchases),
          dollars(r.final),
          dollars(r.settling),
          String(r.created),
          r.ended ? 'Ended' : 'Live',
        ]),
      ];
    }

    case 'statements': {
      // every statement whose month overlaps the dates
      const first = q.from.slice(0, 8) + '01';
      const rows = await run(sql`
        select to_char(s.month, 'YYYY-MM') as month, cr.name as creator, b.name as brand, s.status::text as status,
          s.sales_base_cents, s.settling_sales_cents, s.commission_cents, s.retainer_cents, s.adjustments_cents,
          s.total_cents
        from statements s join creators cr on cr.id = s.creator_id join brands b on b.id = s.brand_id
        where s.month between ${first}::date and ${q.to}::date ${brand(sql`s.brand_id`)}
        order by s.month, b.name, cr.name`);
      return [
        [
          'Month',
          'Creator',
          'Brand',
          'Status',
          'Final sales',
          'Settling sales',
          'Commission',
          'Retainer',
          'Adjustments',
          'Total',
        ],
        ...rows.map((r) => [
          String(r.month),
          String(r.creator),
          String(r.brand),
          STATUS_LABEL[String(r.status)] ?? String(r.status),
          dollars(num(r.sales_base_cents) - num(r.settling_sales_cents)),
          dollars(r.settling_sales_cents),
          dollars(r.commission_cents),
          dollars(r.retainer_cents),
          dollars(r.adjustments_cents),
          dollars(r.total_cents),
        ]),
      ];
    }
  }
}
