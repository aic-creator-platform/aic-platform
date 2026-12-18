/* AIC Creator Platform: queries behind the admin screens, from the database. Every function checks for an admin
   first. Tables come back as display strings, with hidden trailing columns (Id, Slug) the screens' row actions and
   links read; each screen's `cols=` decides what shows. Figures: a day is final once day + 14 < today in the money
   timezone, the last 14 days are settling, and earnings come from statements (worked out by lib/server/money). */
import 'server-only';
import { desc, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { applications } from '@/db/schema';
import { db } from '@/lib/server/db';
import { ago, cents, PLACEMENT_NAME, placementNames, shortDate, waited } from '@/lib/server/display';
import { monthCalendar, getMoneySettings, type MoneySettings, type MonthCalendar } from '@/lib/server/money/config';
import {
  addDays,
  ATTRIBUTION_DAYS,
  dayLabel,
  isMonthKey,
  monthLabel,
  monthOf,
  parseMonth,
  shiftMonth,
  todayIn,
} from '@/lib/server/money/dates';
import { payoutBatches, reconciliation } from '@/lib/server/money/export';
import { getSetting, getSettingSecret, maskWebhook } from '@/lib/server/settings';
import { listPublishers } from '@/lib/server/amazon/links';
import { campaignRates, creatorCampaignRates } from '@/lib/server/rates';
import { requireActor } from '@/lib/server/viewer';
import { MONTHS_LONG } from '@/lib/format';
import { HIDDEN_LINKS_NOTE, linkPlacements } from '@/lib/placements';
import type {
  PlacementKind,
  DiscordPreview,
  PlatformSettings,
  AdminOverviewData,
  CommissionRuleView,
  InviteDraft,
  StatementDoc,
  StatementMonths,
  StatementStatus,
  TableData,
} from '@/lib/types';

/* ---- shared helpers ---- */

async function rowsOf<T>(q: SQL): Promise<T[]> {
  return (await db().execute(q)) as unknown as T[];
}
const num = (v: unknown) => Number(v ?? 0);
const isId = (v: string) => z.uuid().safeParse(v).success;
const plural = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many);

/** today in the money timezone, and the day ranges the screens report */
interface Clock {
  settings: MoneySettings;
  today: string;
  /** the last final day: day + 14 < today */
  lastFinal: string;
  /** the last 30 days, from30 to yesterday */
  from30: string;
  to: string;
}

async function clock(): Promise<Clock> {
  const settings = await getMoneySettings();
  const today = todayIn(settings.timezone);
  return {
    settings,
    today,
    lastFinal: addDays(today, -(ATTRIBUTION_DAYS + 1)),
    from30: addDays(today, -30),
    to: addDays(today, -1),
  };
}

/** the month the screens report earnings for: last month while it is still settling, else this month */
async function reportMonth(c: Clock): Promise<MonthCalendar> {
  const prev = shiftMonth(monthOf(c.today), -1);
  const cal = await monthCalendar(prev, { today: c.today, settings: c.settings });
  if (cal.status === 'open') return cal;
  return monthCalendar(monthOf(c.today), { today: c.today, settings: c.settings });
}

const monthWord = (key: string) => MONTHS_LONG[Number(key.slice(5, 7)) - 1];

const STATUS_LABEL: Record<string, StatementStatus> = {
  open: 'Settling',
  final: 'Final',
  approved: 'Approved',
  locked: 'Locked',
  paid: 'Paid',
};
const METHOD_LABEL: Record<string, string> = { paypal: 'PayPal', bank: 'Bank transfer', wise: 'Wise' };

/** "7:12" in the money timezone */
function clockTime(d: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '0';
  return Number(get('hour')) + ':' + get('minute');
}

/** "Today at 7:12", "Yesterday at 23:40", "Dec 2 at 6:05", "Never" */
function syncWhen(d: Date | string | null, c: Clock): string {
  if (!d) return 'Never';
  const at = new Date(d);
  const day = todayIn(c.settings.timezone, at);
  const t = clockTime(at, c.settings.timezone);
  if (day === c.today) return 'Today at ' + t;
  if (day === addDays(c.today, -1)) return 'Yesterday at ' + t;
  return dayLabel(day) + ' at ' + t;
}

/** a link as the tables show it: no scheme, no www */

const ADS_STATE: Record<string, string> = {
  connected: 'Connected',
  // connected, but no advertiser profile chosen yet: nothing syncs and no links are made until the brand picks one
  'needs-profile': 'Choose profile',
  failed: 'Failed',
  expired: 'Expired',
  disconnected: 'Not connected',
};

/** Every brand with its marketplace, Amazon Ads state, campaigns, creators, final sales over the last 30 days (days
    whose 14-day window has closed) and last sync. Admins only. Hidden: Id, Slug. */
export async function listBrands(archived = false): Promise<TableData> {
  await requireActor('admin');
  const rows = (await db().execute(sql`
    select b.id, b.slug, b.name, b.marketplace,
      case when ac.status = 'connected' and ac.profile_id is null then 'needs-profile' else ac.status::text end as ads,
      ac.last_sync_at,
      exists (select 1 from invites i where i.brand_id = b.id and i.kind = 'brand-user' and i.accepted_at is null
              and i.revoked_at is null and i.expires_at > now()) as invite_open,
      (select count(*)::int from campaigns c where c.brand_id = b.id and c.status <> 'archived') as campaigns,
      (select count(distinct cc.creator_id)::int from campaign_creators cc join campaigns c on c.id = cc.campaign_id
        where c.brand_id = b.id and cc.status = 'active') as creators,
      (select coalesce(sum(m.sales_cents), 0)::bigint from all_daily_metrics m
        where m.brand_id = b.id and m.day between current_date - 30 and current_date - 15) as final_30
    from brands b
    left join amazon_connections ac on ac.brand_id = b.id
    where ${archived ? sql`b.archived_at is not null` : sql`b.archived_at is null`}
    order by b.name`)) as unknown as {
    id: string;
    slug: string;
    name: string;
    marketplace: string;
    ads: string | null;
    last_sync_at: Date | null;
    invite_open: boolean;
    campaigns: number;
    creators: number;
    final_30: string | number;
  }[];
  return {
    head: [
      'Brand',
      'Marketplace',
      'Amazon Ads',
      'Campaigns',
      'Creators',
      'Final sales, 30 days',
      'Last sync',
      'Id',
      'Slug',
    ],
    rows: rows.map((b) => [
      b.name,
      b.marketplace.charAt(0).toUpperCase() + b.marketplace.slice(1),
      b.ads ? ADS_STATE[b.ads] : b.invite_open ? 'Invite sent' : 'Not connected',
      String(b.campaigns),
      String(b.creators),
      cents(Number(b.final_30)),
      b.last_sync_at ? ago(new Date(b.last_sync_at)) : 'Never',
      b.id,
      b.slug,
    ]),
  };
}

/** One brand's id by its slug (or id), for the brand detail page. Admins only; null when there is none. */
/** The Amazon CSV import's choices for a brand: each open campaign and the creators on it (active or invited). */
export async function getCsvImportChoices(
  brandId: string,
): Promise<{ id: string; name: string; creators: { id: string; name: string }[] }[]> {
  await requireActor('admin');
  const rows = await rowsOf<{
    campaign_id: string;
    campaign: string;
    creator_id: string | null;
    creator: string | null;
  }>(sql`
    select ca.id as campaign_id, ca.name as campaign, cr.id as creator_id, cr.name as creator
    from campaigns ca
    left join campaign_creators cc on cc.campaign_id = ca.id and cc.status in ('active', 'invited')
    left join creators cr on cr.id = cc.creator_id
    where ca.brand_id = ${brandId}::uuid and ca.status <> 'archived'
    order by ca.name, cr.name`);
  const out = new Map<string, { id: string; name: string; creators: { id: string; name: string }[] }>();
  for (const r of rows) {
    const c = out.get(r.campaign_id) ?? { id: r.campaign_id, name: r.campaign, creators: [] };
    if (r.creator_id && r.creator) c.creators.push({ id: r.creator_id, name: r.creator });
    out.set(r.campaign_id, c);
  }
  return [...out.values()];
}

/** how many brands are archived (the Brands screen's link to them) */
export async function countArchivedBrands(): Promise<number> {
  await requireActor('admin');
  const [r] = await rowsOf<{ n: number }>(sql`select count(*)::int as n from brands where archived_at is not null`);
  return num(r?.n);
}

export async function findBrandRef(
  ref: string,
): Promise<{ id: string; slug: string; name: string; initials: string; archived: boolean } | null> {
  await requireActor('admin');
  const [b] = await rowsOf<{ id: string; slug: string; name: string; initials: string; archived: boolean }>(sql`
    select id, slug, name, initials, archived_at is not null as archived from brands
    where ${isId(ref) ? sql`id = ${ref}::uuid or slug = ${ref}` : sql`slug = ${ref}`}
    limit 1`);
  return b ?? null;
}

/** One brand's Amazon Ads connection as the admin brand page shows it. Admins only. */
export async function getBrandConnection(
  brandId: string,
): Promise<{ status: string; tone: 'final' | 'settling' | 'fail'; lastSync: string; accountType: string }> {
  await requireActor('admin');
  if (!isId(brandId)) return { status: 'Not connected', tone: 'settling', lastSync: 'Never', accountType: 'seller' };
  const c = await clock();
  const [r] = await rowsOf<{ status: string | null; last_sync_at: Date | null; account_type: string | null }>(sql`
    select case when ac.status = 'connected' and ac.profile_id is null then 'needs-profile' else ac.status::text end
        as status, ac.last_sync_at, b.account_type
    from brands b left join amazon_connections ac on ac.brand_id = b.id
    where b.id = ${brandId}::uuid`);
  const status = r?.status ? ADS_STATE[r.status] : 'Not connected';
  return {
    status,
    tone: r?.status === 'connected' ? 'final' : r?.status === 'failed' || r?.status === 'expired' ? 'fail' : 'settling',
    lastSync: r?.last_sync_at ? syncWhen(r.last_sync_at, c) : 'Never',
    accountType: r?.account_type ?? 'seller',
  };
}

/** Creators, by view: all (active and inactive), invited, or applied (the applications). Admins only. The "Earned"
    column is the reported month's statements (last month while it is settling). Hidden: Id, Slug. */
export async function listCreators(view: 'all' | 'invited' | 'applied' = 'all'): Promise<TableData> {
  await requireActor('admin');
  if (view === 'applied') return listApplications();
  if (view === 'invited') {
    const rows = await rowsOf<{
      id: string;
      slug: string;
      name: string;
      handle: string | null;
      email: string;
      brands: string | null;
      campaigns: string | null;
    }>(sql`
      select cr.id, cr.slug, cr.name, cr.handle, cr.email,
        (select string_agg(distinct b.name, ', ') from campaign_creators cc join campaigns ca on ca.id = cc.campaign_id
          join brands b on b.id = ca.brand_id where cc.creator_id = cr.id and cc.status = 'invited') as brands,
        (select string_agg(distinct ca.name, ', ') from campaign_creators cc join campaigns ca on ca.id = cc.campaign_id
          where cc.creator_id = cr.id and cc.status = 'invited') as campaigns
      from creators cr
      where cr.status = 'invited'
        or exists (select 1 from campaign_creators cc where cc.creator_id = cr.id and cc.status = 'invited')
          and not exists (select 1 from campaign_creators cc where cc.creator_id = cr.id and cc.status = 'active')
      order by cr.name
      limit 10000`);
    return {
      head: ['Creator', 'Handle', 'Email', 'Brands', 'Campaigns', 'Id', 'Slug'],
      rows: rows.map((r) => [
        r.name,
        r.handle ? '@' + r.handle : '',
        r.email,
        r.brands ?? '',
        r.campaigns ?? '',
        r.id,
        r.slug,
      ]),
    };
  }
  const c = await clock();
  const month = await reportMonth(c);
  const rows = await rowsOf<{
    id: string;
    slug: string;
    name: string;
    handle: string | null;
    email: string;
    status: string;
    brands: string | null;
    campaigns: string | null;
    placements: PlacementKind[];
    clicks: number;
    final_sales: string | number;
    earned: string | number;
  }>(sql`
    with m as (
      select d.creator_id, sum(d.clicks)::int as clicks,
        coalesce(sum(d.sales_cents) filter (where d.day <= ${c.lastFinal}::date), 0)::bigint as final_sales
      from all_daily_metrics d
      where d.day between ${c.from30}::date and ${c.to}::date and d.creator_id is not null
      group by d.creator_id
    ), s as (
      select creator_id, sum(total_cents)::bigint as earned from statements
      where month = ${month.month.first}::date group by creator_id
    )
    select cr.id, cr.slug, cr.name, cr.handle, cr.email, cr.status,
      (select string_agg(distinct b.name, ', ') from campaign_creators cc join campaigns ca on ca.id = cc.campaign_id
        join brands b on b.id = ca.brand_id where cc.creator_id = cr.id and cc.status = 'active') as brands,
      (select string_agg(distinct ca.name, ', ') from campaign_creators cc join campaigns ca on ca.id = cc.campaign_id
        where cc.creator_id = cr.id and cc.status = 'active') as campaigns,
      coalesce((select array_agg(p.placement::text order by p.placement) from creator_placements p
        where p.creator_id = cr.id), '{}') as placements,
      coalesce(m.clicks, 0) as clicks, coalesce(m.final_sales, 0) as final_sales, coalesce(s.earned, 0) as earned
    from creators cr
    left join m on m.creator_id = cr.id
    left join s on s.creator_id = cr.id
    where cr.status in ('active', 'inactive')
    order by coalesce(s.earned, 0) desc, coalesce(m.final_sales, 0) desc, cr.name
    limit 10000`);
  return {
    head: [
      '#',
      'Creator',
      'Handle',
      'Email',
      'Brands',
      'Campaigns',
      'Placements',
      'Clicks',
      'Final sales',
      'Earned, ' + monthWord(month.month.key),
      'Status',
      'Id',
      'Slug',
    ],
    rows: rows.map((r, i) => [
      String(i + 1),
      r.name,
      r.handle ? '@' + r.handle : '',
      r.email,
      r.brands ?? '',
      r.campaigns ?? '',
      placementNames(r.placements),
      num(r.clicks).toLocaleString('en-US'),
      cents(num(r.final_sales)),
      cents(num(r.earned)),
      r.status === 'active' ? 'Active' : 'Inactive',
      r.id,
      r.slug,
    ]),
  };
}

/** One creator for the admin creator page, by slug (or id): who they are, their 30-day figures, the reported
    month's earnings and their own commission rule. Admins only; null when there is none. */
export async function getAdminCreator(ref: string): Promise<{
  id: string;
  slug: string;
  name: string;
  firstName: string;
  handle: string;
  photo: string;
  status: string;
  stats: { clicks: number; finalSales: number; earnedMonth: string; earned: number };
  /** their own rates, one per campaign (or brand) that has them */
  rules: CommissionRuleView[];
  /** how and where they asked to be paid; null until they say */
  payout: { method: string | null; email: string | null };
} | null> {
  await requireActor('admin');
  const [cr] = await rowsOf<{
    id: string;
    slug: string;
    name: string;
    handle: string | null;
    photo_key: string | null;
    status: string;
    payout_method: string | null;
    payout_email: string | null;
  }>(sql`
    select id, slug, name, handle, photo_key, status, payout_method, payout_email from creators
    where ${isId(ref) ? sql`id = ${ref}::uuid or slug = ${ref}` : sql`slug = ${ref}`}
    limit 1`);
  if (!cr) return null;
  const c = await clock();
  const month = await reportMonth(c);
  const [f] = await rowsOf<{ clicks: number; final_sales: string; earned: string }>(sql`
    select
      coalesce((select sum(d.clicks) from all_daily_metrics d
        where d.creator_id = ${cr.id}::uuid and d.day between ${c.from30}::date and ${c.to}::date), 0)::int as clicks,
      coalesce((select sum(d.sales_cents) from all_daily_metrics d
        where d.creator_id = ${cr.id}::uuid and d.day between ${c.from30}::date and ${c.lastFinal}::date), 0)::text
        as final_sales,
      coalesce((select sum(total_cents) from statements where creator_id = ${cr.id}::uuid
        and month = ${month.month.first}::date), 0)::text as earned`);
  const rules = await rulesFor(cr.id, c.today);
  return {
    id: cr.id,
    slug: cr.slug,
    name: cr.name,
    firstName: cr.name.split(' ')[0],
    handle: cr.handle ?? '',
    // a real creator never wears a stock face: no photo, and the page shows their initials
    photo: cr.photo_key ?? '',
    status: cr.status.charAt(0).toUpperCase() + cr.status.slice(1),
    stats: {
      clicks: num(f?.clicks),
      finalSales: num(f?.final_sales) / 100,
      earnedMonth: monthWord(month.month.key),
      earned: num(f?.earned) / 100,
    },
    rules: rules.sort((a, b) => (a.scope ?? '').localeCompare(b.scope ?? '')),
    payout: { method: cr.payout_method ? METHOD_LABEL[cr.payout_method] : null, email: cr.payout_email },
  };
}

/** One creator's links across campaigns, clicks over the last 30 days, at the rate in force today. Admins only.
    Hidden: Id. */
export async function listCreatorLinks(creatorId: string): Promise<TableData> {
  await requireActor('admin');
  const head = ['Campaign', 'Placement', 'Rate', 'Clicks', 'Link', 'Created', 'Id'];
  if (!isId(creatorId)) return { head, rows: [] };
  const c = await clock();
  const rows = await rowsOf<{
    id: string;
    campaign_id: string;
    campaign: string;
    brand: string;
    placement: PlacementKind;
    url: string;
    created_at: Date;
    clicks: number;
  }>(sql`
    select l.id, l.campaign_id, ca.name as campaign, b.name as brand, l.placement, l.url, l.created_at,
      coalesce((select sum(d.clicks) from link_daily_metrics d where d.link_id = l.id
        and d.day between ${c.from30}::date and ${c.to}::date), 0)::int as clicks
    from tracking_links l join campaigns ca on ca.id = l.campaign_id join brands b on b.id = l.brand_id
    where l.creator_id = ${creatorId}::uuid and l.ended_at is null
    order by ca.name, l.placement
    limit 500`);
  const rates = new Map<string, Record<PlacementKind, number>>();
  for (const id of new Set(rows.map((r) => r.campaign_id))) rates.set(id, await creatorCampaignRates(creatorId, id));
  return {
    head,
    rows: rows.map((r) => [
      r.campaign + ', ' + r.brand,
      PLACEMENT_NAME[r.placement],
      (rates.get(r.campaign_id)?.[r.placement] ?? 0) + '%',
      num(r.clicks).toLocaleString('en-US'),
      r.url,
      shortDate(r.created_at),
      r.id,
    ]),
  };
}

/** a statement's one-line state: "Ready to lock after Dec 28", "Locked Nov 18" */
function statusLine(
  s: { status: string; approved_at: Date | null; locked_at: Date | null; paid_on: string | null },
  cal: MonthCalendar,
): string {
  switch (s.status) {
    case 'open':
      return 'Settling, final after ' + cal.finalAfterLabel;
    case 'final':
      return cal.lockReady ? 'Final, ready to approve' : 'Final, ready to lock after ' + cal.lockAfterLabel;
    case 'approved':
      return cal.lockReady ? 'Approved, ready to lock' : 'Ready to lock after ' + cal.lockAfterLabel;
    case 'locked':
      return 'Locked ' + (s.locked_at ? shortDate(s.locked_at) : '');
    default:
      return 'Paid ' + (s.paid_on ? shortDate(s.paid_on) : '');
  }
}

/** One creator's monthly statements, newest first. Admins only. Hidden: Id. */
export async function listCreatorStatements(creatorId: string): Promise<TableData> {
  await requireActor('admin');
  const head = ['Month', 'Brand', 'Total', 'Status', 'Status line', 'Id'];
  if (!isId(creatorId)) return { head, rows: [] };
  const c = await clock();
  const rows = await rowsOf<{
    id: string;
    month: string;
    brand: string;
    total_cents: string;
    status: string;
    approved_at: Date | null;
    locked_at: Date | null;
    paid_on: string | null;
  }>(sql`
    select s.id, to_char(s.month, 'YYYY-MM') as month, b.name as brand, s.total_cents::text, s.status,
      s.approved_at, s.locked_at, s.paid_on::text
    from statements s join brands b on b.id = s.brand_id
    where s.creator_id = ${creatorId}::uuid
    order by s.month desc, b.name
    limit 120`);
  const cals = new Map<string, MonthCalendar>();
  for (const m of new Set(rows.map((r) => r.month)))
    cals.set(m, await monthCalendar(m, { today: c.today, settings: c.settings }));
  return {
    head,
    rows: rows.map((r) => [
      monthLabel(r.month),
      r.brand,
      cents(num(r.total_cents)),
      STATUS_LABEL[r.status],
      statusLine(r, cals.get(r.month)!),
      r.id,
    ]),
  };
}

const APPLICATION_STATUS = { new: 'New', 'under-review': 'Under review', approved: 'Approved', declined: 'Declined' };

/** Creator applications, newest first, with their status and how long they've waited. Admins only. The hidden Id
    column is what Approve and Decline act on. */
export async function listApplications(): Promise<TableData> {
  await requireActor('admin');
  const rows = await db().select().from(applications).orderBy(desc(applications.createdAt)).limit(500);
  return {
    head: [
      'Creator',
      'Handle',
      'Social accounts',
      'Placements',
      'Applied',
      'Waiting',
      'Status',
      'Anything else?',
      'Id',
    ],
    rows: rows.map((a) => [
      a.fullName,
      '@' + a.handle,
      a.platform === 'instagram' ? 'Instagram' : 'Facebook',
      placementNames(a.placements),
      shortDate(a.createdAt),
      a.status === 'new' || a.status === 'under-review' ? waited(a.createdAt) : '',
      APPLICATION_STATUS[a.status],
      '',
      a.id,
    ]),
  };
}

/** a campaign's status on the screens: Draft, Scheduled, Live or Ended */
function campaignState(status: string, startsOn: string, endsOn: string | null, today: string): string {
  if (status === 'draft') return 'Draft';
  if (status === 'archived') return 'Ended';
  if (startsOn > today) return 'Scheduled';
  if (endsOn && endsOn < today) return 'Ended';
  return 'Live';
}

/** Every campaign across brands, with creators on it, dates, final and settling sales. Admins only.
    Hidden: Id, Slug, Brand slug. */
export async function listAllCampaigns(): Promise<TableData> {
  await requireActor('admin');
  const c = await clock();
  const rows = await rowsOf<{
    id: string;
    slug: string;
    name: string;
    brand: string;
    brand_slug: string;
    status: string;
    starts_on: string;
    ends_on: string | null;
    creators: number;
    final_sales: string;
    settling: string;
  }>(sql`
    with m as (
      select d.campaign_id,
        coalesce(sum(d.sales_cents) filter (where d.day <= ${c.lastFinal}::date), 0)::text as final_sales,
        coalesce(sum(d.sales_cents) filter (where d.day > ${c.lastFinal}::date), 0)::text as settling
      from all_daily_metrics d
      group by d.campaign_id
    )
    select ca.id, ca.slug, ca.name, b.name as brand, b.slug as brand_slug, ca.status, ca.starts_on::text,
      ca.ends_on::text,
      (select count(*)::int from campaign_creators cc where cc.campaign_id = ca.id and cc.status = 'active') as creators,
      coalesce(m.final_sales, '0') as final_sales, coalesce(m.settling, '0') as settling
    from campaigns ca join brands b on b.id = ca.brand_id
    left join m on m.campaign_id = ca.id
    where b.archived_at is null
    order by b.name, ca.starts_on, ca.name`);
  return {
    head: [
      'Campaign',
      'Brand',
      'Creators',
      'Starts',
      'Ends',
      'Final sales',
      'Settling',
      'Status',
      'Id',
      'Slug',
      'Brand slug',
    ],
    rows: rows.map((r) => [
      r.name,
      r.brand,
      String(r.creators),
      shortDate(r.starts_on),
      r.ends_on ? shortDate(r.ends_on) : 'No end date',
      cents(num(r.final_sales)),
      cents(num(r.settling)),
      campaignState(r.status, r.starts_on, r.ends_on, c.today),
      r.id,
      r.slug,
      r.brand_slug,
    ]),
  };
}

/** One campaign for its admin page: everything the edit form holds, its brand, state, and counts. Admins only. */
export interface AdminCampaign {
  id: string;
  slug: string;
  name: string;
  brand: string;
  brandSlug: string;
  productName: string;
  productLine: string;
  productAsin: string;
  productUrl: string;
  image: string;
  startsOn: string;
  endsOn: string;
  brief: string;
  dos: string[];
  donts: string[];
  deliverables: string[];
  status: 'draft' | 'active' | 'archived';
  /** Live, Scheduled, Ended, Draft or Archived */
  state: string;
  creators: number;
  invited: number;
  links: number;
}

export async function getAdminCampaign(id: string): Promise<AdminCampaign | null> {
  await requireActor('admin');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const c = await clock();
  const [r] = await rowsOf<{
    id: string;
    slug: string;
    name: string;
    brand: string;
    brand_slug: string;
    product_name: string;
    product_line: string | null;
    product_asin: string | null;
    product_url: string | null;
    product_image_key: string | null;
    starts_on: string;
    ends_on: string | null;
    brief: string;
    dos: string[];
    donts: string[];
    deliverables: string[];
    status: 'draft' | 'active' | 'archived';
    creators: number;
    invited: number;
    links: number;
  }>(sql`
    select ca.id, ca.slug, ca.name, b.name as brand, b.slug as brand_slug, ca.product_name, ca.product_line,
      ca.product_asin, ca.product_url, ca.product_image_key, ca.starts_on::text, ca.ends_on::text, ca.brief, ca.dos,
      ca.donts, ca.deliverables, ca.status,
      (select count(*)::int from campaign_creators cc where cc.campaign_id = ca.id and cc.status = 'active') as creators,
      (select count(*)::int from campaign_creators cc where cc.campaign_id = ca.id and cc.status = 'invited') as invited,
      (select count(*)::int from tracking_links l where l.campaign_id = ca.id) as links
    from campaigns ca join brands b on b.id = ca.brand_id
    where ca.id = ${id}::uuid`);
  if (!r) return null;
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    brand: r.brand,
    brandSlug: r.brand_slug,
    productName: r.product_name,
    productLine: r.product_line ?? '',
    productAsin: r.product_asin ?? '',
    productUrl: r.product_url ?? '',
    image: r.product_image_key && /^https:\/\//.test(r.product_image_key) ? r.product_image_key : '',
    startsOn: r.starts_on,
    endsOn: r.ends_on ?? '',
    brief: r.brief,
    dos: r.dos,
    donts: r.donts,
    deliverables: r.deliverables,
    status: r.status,
    state: r.status === 'archived' ? 'Archived' : campaignState(r.status, r.starts_on, r.ends_on, c.today),
    creators: num(r.creators),
    invited: num(r.invited),
    links: num(r.links),
  };
}

/** A campaign's invites without an answer yet, newest first, with whether the emailed link still works. Admins only.
    Hidden: Id (the invite, for Withdraw). */
export async function listCampaignInvites(campaignId: string): Promise<TableData> {
  await requireActor('admin');
  const rows = isId(campaignId)
    ? await rowsOf<{
        id: string;
        name: string;
        email: string;
        created_at: Date;
        open: boolean;
        has_login: boolean;
      }>(sql`
        select distinct on (i.creator_id) i.id, cr.name, cr.email, i.created_at, i.expires_at > now() as open,
          cr.user_id is not null as has_login
        from campaign_creators cc
        join invites i on i.campaign_id = cc.campaign_id and i.creator_id = cc.creator_id
        join creators cr on cr.id = cc.creator_id
        where cc.campaign_id = ${campaignId}::uuid and cc.status = 'invited'
          and i.accepted_at is null and i.revoked_at is null
        order by i.creator_id, i.created_at desc`)
    : [];
  return {
    head: ['Creator', 'Email', 'Invited', 'Account', 'Status', 'Id'],
    rows: rows
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .map((r) => [
        r.name,
        r.email,
        shortDate(r.created_at),
        r.has_login ? 'Has an account' : 'No account yet',
        r.open ? 'Waiting' : 'Expired',
        r.id,
      ]),
  };
}

/** Creators on a campaign whose links are missing, each with what is holding them up, so nobody waits unseen.
    Someone who joined in the last half hour isn't late yet. Admins only. */
export async function listMissingLinks(campaignId: string): Promise<{ name: string; slug: string; why: string }[]> {
  await requireActor('admin');
  if (!isId(campaignId)) return [];
  const [rows, publishers] = await Promise.all([
    rowsOf<{
      name: string;
      slug: string;
      placements: PlacementKind[];
      linked: PlacementKind[];
      product_url: string | null;
      ads: string | null;
      profile_id: string | null;
      advertiser_id: string | null;
      brand: string;
    }>(sql`
      select cr.name, cr.slug, ca.product_url, ac.status as ads, ac.profile_id, ac.advertiser_id, b.name as brand,
        coalesce((select array_agg(p.placement::text) from creator_placements p where p.creator_id = cr.id), '{}') as placements,
        coalesce((select array_agg(l.placement::text) from tracking_links l where l.campaign_id = ca.id
          and l.creator_id = cr.id and l.ended_at is null), '{}') as linked
      from campaign_creators cc join creators cr on cr.id = cc.creator_id join campaigns ca on ca.id = cc.campaign_id
        join brands b on b.id = ca.brand_id left join amazon_connections ac on ac.brand_id = b.id
      where cc.campaign_id = ${campaignId}::uuid and cc.status = 'active' and ca.status <> 'archived'
        and (cc.joined_at is null or cc.joined_at < now() - interval '30 minutes')
      order by cr.name`),
    getSetting('amazon').then((a) => a.publishers),
  ]);
  return rows.flatMap((r) => {
    const missing = linkPlacements(r.placements).filter((p) => !r.linked.includes(p));
    if (r.placements.length && !missing.length) return [];
    const noPublisher = missing.filter((p) => !(publishers[p] || (p === 'manychat-growth' && publishers.manychat)));
    const why = !r.placements.length
      ? 'hasn’t chosen their placements yet'
      : !r.product_url
        ? 'the campaign has no Amazon product yet'
        : !r.ads || !['connected', 'failed'].includes(r.ads) || !r.profile_id
          ? r.brand + ' hasn’t connected Amazon Ads'
          : !r.advertiser_id
            ? 'no advertiser is chosen in ' + r.brand + '’s Amazon Ads'
            : noPublisher.length
              ? 'no Amazon publisher is chosen for ' + placementNames(noPublisher) + ' (Settings)'
              : 'Amazon hasn’t made ' + placementNames(missing) + ' yet; it’s tried again every day';
    return [{ name: r.name, slug: r.slug, why }];
  });
}

/** Tracking links across brands, newest first (up to 10,000 live links), with 30-day clicks, purchases and final sales.
    Admins only. Hidden: Id, Creator slug. */
export async function listAllTrackingLinks(): Promise<TableData> {
  await requireActor('admin');
  const c = await clock();
  const rows = await rowsOf<{
    id: string;
    url: string;
    creator: string;
    creator_slug: string;
    brand: string;
    campaign: string;
    placement: PlacementKind;
    clicks: number;
    purchases: number;
    final_sales: string;
    created_at: Date;
  }>(sql`
    with recent as (
      select l.id, l.url, l.creator_id, l.brand_id, l.campaign_id, l.placement, l.created_at
      from tracking_links l where l.ended_at is null order by l.created_at desc, l.id limit 10000
    ), m as (
      select d.link_id, sum(d.clicks)::int as clicks, sum(d.purchases)::int as purchases,
        coalesce(sum(d.sales_cents) filter (where d.day <= ${c.lastFinal}::date), 0)::text as final_sales
      from link_daily_metrics d join recent r on r.id = d.link_id
      where d.day between ${c.from30}::date and ${c.to}::date
      group by d.link_id
    )
    select r.id, r.url, cr.name as creator, cr.slug as creator_slug, b.name as brand, ca.name as campaign,
      r.placement, coalesce(m.clicks, 0) as clicks, coalesce(m.purchases, 0) as purchases,
      coalesce(m.final_sales, '0') as final_sales, r.created_at
    from recent r join creators cr on cr.id = r.creator_id join brands b on b.id = r.brand_id
    join campaigns ca on ca.id = r.campaign_id
    left join m on m.link_id = r.id
    order by r.created_at desc, r.id`);
  return {
    head: [
      'Link',
      'Creator',
      'Brand',
      'Campaign',
      'Placement',
      'Clicks',
      'Purchases',
      'Final sales',
      'Created',
      'Id',
      'Creator slug',
    ],
    rows: rows.map((r) => [
      r.url,
      r.creator,
      r.brand,
      r.campaign,
      PLACEMENT_NAME[r.placement],
      num(r.clicks).toLocaleString('en-US'),
      num(r.purchases).toLocaleString('en-US'),
      cents(num(r.final_sales)),
      shortDate(r.created_at),
      r.id,
      r.creator_slug,
    ]),
  };
}

/** Statements for one month ("2026-11"), largest first, with their status and payout. Admins only.
    Hidden: Id, Slug (the creator's), Changed ("yes" when the figures moved since approval). */
export async function listStatements(month: string): Promise<TableData> {
  await requireActor('admin');
  const head = [
    'Creator',
    'Brand',
    'Commission',
    'Retainer',
    'Adjustments',
    'Total',
    'Status',
    'Paid on',
    'Method',
    'Reference',
    'Id',
    'Slug',
    'Changed',
  ];
  if (!isMonthKey(month)) return { head, rows: [] };
  const rows = await rowsOf<{
    id: string;
    creator: string;
    slug: string;
    brand: string;
    commission_cents: string;
    retainer_cents: string;
    adjustments_cents: string;
    total_cents: string;
    status: string;
    paid_on: string | null;
    payout_method: string | null;
    payout_ref: string | null;
    changed: boolean;
  }>(sql`
    select s.id, cr.name as creator, cr.slug, b.name as brand, s.commission_cents::text, s.retainer_cents::text,
      s.adjustments_cents::text, s.total_cents::text, s.status, s.paid_on::text, s.payout_method, s.payout_ref,
      (s.changed_since_approval is not null) as changed
    from statements s join creators cr on cr.id = s.creator_id join brands b on b.id = s.brand_id
    where s.month = ${parseMonth(month).first}::date
    order by s.total_cents desc, cr.name, b.name
    limit 5000`);
  return {
    head,
    rows: rows.map((r) => [
      r.creator,
      r.brand,
      cents(num(r.commission_cents)),
      cents(num(r.retainer_cents)),
      cents(num(r.adjustments_cents)),
      cents(num(r.total_cents)),
      STATUS_LABEL[r.status],
      r.paid_on ? shortDate(r.paid_on) : '',
      r.payout_method ? METHOD_LABEL[r.payout_method] : '',
      r.payout_ref ?? '',
      r.id,
      r.slug,
      r.changed ? 'yes' : '',
    ]),
  };
}

/** A payout batch: the statements paid together on one date by one method. */
export interface PayoutBatch {
  id?: string;
  date: string;
  month: string;
  statements: number;
  total: number;
  method: string;
  reference: string;
}

/** Payout batches, newest first. Admins only. */
export async function listPayoutBatches(): Promise<PayoutBatch[]> {
  const v = await requireActor('admin');
  const batches = await payoutBatches(v, { limit: 200 });
  return batches.map((b) => ({
    id: b.id,
    date: shortDate(b.paidOn),
    month: b.month,
    statements: b.statements,
    total: b.totalCents / 100,
    method: b.methodLabel,
    reference: b.reference,
  }));
}

/** A month's reconciliation: locked total against paid out, and the locked statements not yet paid that make up
    the difference. */
export interface ReconMonth {
  month: string;
  label: string;
  statements: string;
  locked: number;
  paid: number;
  unpaid: { id: string; creator: string; brand: string; total: number; lockedOn: string }[];
}

/** Reconciliation by month, newest first, with the unpaid statements behind each difference. Admins only. */
export async function listReconMonths(): Promise<ReconMonth[]> {
  const v = await requireActor('admin');
  const months = await reconciliation(v, { months: 24, withUnpaid: true });
  return months
    .filter((m) => m.lockedCount > 0)
    .map((m) => ({
      month: m.month,
      label: m.label,
      statements: m.lockedCount + ' of ' + m.statements + ' locked',
      locked: m.lockedCents / 100,
      paid: m.paidCents / 100,
      unpaid: (m.unpaid ?? []).map((u) => ({
        id: u.id,
        creator: u.creator,
        brand: u.brand,
        total: u.totalCents / 100,
        lockedOn: u.lockedOn ? shortDate(u.lockedOn) : '',
      })),
    }));
}

/** Locked totals against payouts, by month. Admins only. */
export async function listReconciliation(): Promise<TableData> {
  const months = await listReconMonths();
  return {
    head: ['Month', 'Statements', 'Locked total', 'Paid out', 'Difference'],
    rows: months.map((m) => [
      m.label,
      m.statements,
      cents(Math.round(m.locked * 100)),
      cents(Math.round(m.paid * 100)),
      cents(Math.round((m.locked - m.paid) * 100)),
    ]),
  };
}

/** Weekly and monthly email reports by brand: both go to every brand with a report recipient. Admins only.
    Hidden: Id, Slug. */
/** Each brand's report emails: whether the weekly and monthly reports are on, and how many people get them. */
export async function listReportSettings(): Promise<
  { id: string; slug: string; name: string; weekly: boolean; monthly: boolean; recipients: number }[]
> {
  await requireActor('admin');
  return rowsOf<{ id: string; slug: string; name: string; weekly: boolean; monthly: boolean; recipients: number }>(sql`
    select b.id, b.slug, b.name, b.weekly_report as weekly, b.monthly_report as monthly,
      (select count(*)::int from report_recipients r where r.brand_id = b.id) as recipients
    from brands b where b.archived_at is null order by b.name`);
}

/* per-day sales and clicks across brands, with each day's creator earnings: its sales times its month's effective
   commission rate on the statements (commission over sales base), so the trend agrees with the statements */
async function dailyTotals(from: string, to: string, brandId: string | null = null) {
  const brand = (col: SQL) => (brandId ? sql`and ${col} = ${brandId}::uuid` : sql``);
  return rowsOf<{ day: string; sales: string; clicks: number; earned: string }>(sql`
    with r as (
      select to_char(month, 'YYYY-MM') as m,
        case when sum(sales_base_cents) > 0 then sum(commission_cents)::numeric / sum(sales_base_cents) else 0 end as rate
      from statements where true ${brand(sql`brand_id`)} group by month
    ), d as (
      select m.day, sum(m.sales_cents) as sales, sum(m.clicks)::int as clicks
      from all_daily_metrics m where m.day between ${from}::date and ${to}::date ${brand(sql`m.brand_id`)}
      group by m.day
    )
    select d.day::text as day, d.sales::text as sales, d.clicks, round(d.sales * coalesce(r.rate, 0))::text as earned
    from d left join r on r.m = to_char(d.day, 'YYYY-MM')
    order by d.day`);
}

/** one day across brands (or of one): sales and commission in dollars */
export type TrendDay = { day: string; sales: number; clicks: number; earned: number };

/** Every day with figures over the last two years, oldest first: the Analytics tiles add up the days of whatever
    range is chosen, and of the one it compares with. Admins only. */
export async function getTrendDays(brandId: string | null = null): Promise<TrendDay[]> {
  await requireActor('admin');
  const c = await clock();
  return (await dailyTotals(addDays(c.today, -732), c.to, brandId)).map((d) => ({
    day: d.day,
    sales: num(d.sales) / 100,
    clicks: num(d.clicks),
    earned: num(d.earned) / 100,
  }));
}

/** Sales, clicks and creator earnings, weekly (the last 12 full weeks, Monday to Sunday) or monthly (the last 5
    months), across brands or for one (`brandId`). A period is Final once every day in it is. Admins only. */
export async function getTrends(per: 'weekly' | 'monthly', brandId: string | null = null): Promise<TableData> {
  await requireActor('admin');
  const c = await clock();
  if (per === 'weekly') {
    // the last full week ends on the Sunday before today (Monday is day 1)
    const dow = new Date(c.today + 'T00:00:00Z').getUTCDay();
    const lastSunday = addDays(c.today, -(dow === 0 ? 7 : dow));
    const from = addDays(lastSunday, -83);
    const days = await dailyTotals(from, lastSunday, brandId);
    const rows: string[][] = [];
    for (let w = 0; w < 12; w++) {
      const start = addDays(from, w * 7);
      const end = addDays(start, 6);
      const inWeek = days.filter((d) => d.day >= start && d.day <= end);
      rows.push([
        shortDate(start) + ' to ' + shortDate(end),
        cents(inWeek.reduce((a, d) => a + num(d.sales), 0)),
        inWeek.reduce((a, d) => a + num(d.clicks), 0).toLocaleString('en-US'),
        cents(inWeek.reduce((a, d) => a + num(d.earned), 0)),
        end <= c.lastFinal ? 'Final' : 'Settling',
        start,
        end,
      ]);
    }
    return { head: ['Week', 'Sales', 'Clicks', 'Creator earnings', 'Style', 'From', 'To'], rows };
  }
  const months = [4, 3, 2, 1, 0].map((k) => shiftMonth(monthOf(c.today), -k));
  const from = parseMonth(months[0]).first;
  const [days, earned] = await Promise.all([
    dailyTotals(from, c.to, brandId),
    rowsOf<{ m: string; total: string }>(sql`
      select to_char(month, 'YYYY-MM') as m, sum(commission_cents)::text as total from statements
      where month >= ${from}::date ${brandId ? sql`and brand_id = ${brandId}::uuid` : sql``} group by month`),
  ]);
  return {
    head: ['Month', 'Sales', 'Clicks', 'Creator earnings', 'Style', 'From', 'To'],
    rows: months.map((m) => {
      const inMonth = days.filter((d) => d.day.startsWith(m));
      return [
        MONTHS_LONG[Number(m.slice(5, 7)) - 1].slice(0, 3) + ' ' + m.slice(0, 4),
        cents(inMonth.reduce((a, d) => a + num(d.sales), 0)),
        inMonth.reduce((a, d) => a + num(d.clicks), 0).toLocaleString('en-US'),
        cents(num(earned.find((e) => e.m === m)?.total)),
        parseMonth(m).last <= c.lastFinal ? 'Final' : 'Settling',
        parseMonth(m).first,
        parseMonth(m).last,
      ];
    }),
  };
}

/** Creator cohorts by the month they joined (their first campaign, else their account), the last 6 cohorts: each
    cohort's attributed sales in its first six months, "(settling)" while a month still has settling days. */
export async function listCohorts(): Promise<TableData> {
  await requireActor('admin');
  const c = await clock();
  const thisMonth = monthOf(c.today);
  const first = shiftMonth(thisMonth, -5);
  const [sizes, sales] = await Promise.all([
    rowsOf<{ cohort: string; creators: number }>(sql`
      with j as (
        select cr.id, to_char(coalesce((select min(cc.joined_at) from campaign_creators cc where cc.creator_id = cr.id),
          cr.created_at), 'YYYY-MM') as cohort
        from creators cr where cr.status in ('active', 'inactive')
      )
      select cohort, count(*)::int as creators from j where cohort >= ${first} group by cohort order by cohort`),
    rowsOf<{ cohort: string; m: string; sales: string }>(sql`
      with j as (
        select cr.id, to_char(coalesce((select min(cc.joined_at) from campaign_creators cc where cc.creator_id = cr.id),
          cr.created_at), 'YYYY-MM') as cohort
        from creators cr where cr.status in ('active', 'inactive')
      )
      select j.cohort, to_char(d.day, 'YYYY-MM') as m, sum(d.sales_cents)::text as sales
      from j join all_daily_metrics d on d.creator_id = j.id
      where j.cohort >= ${first} and d.day <= ${c.to}::date
      group by 1, 2`),
  ]);
  const monthIndex = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7));
  return {
    head: ['Joined', 'Creators', 'Month 1', 'Month 2', 'Month 3', 'Month 4', 'Month 5', 'Month 6'],
    rows: sizes.map((s) => {
      const cells = [0, 1, 2, 3, 4, 5].map((k) => {
        const m = shiftMonth(s.cohort, k);
        if (monthIndex(m) > monthIndex(thisMonth)) return '';
        const v = sales.filter((x) => x.cohort === s.cohort && x.m === m).reduce((a, x) => a + num(x.sales), 0);
        return cents(v) + (parseMonth(m).last > c.lastFinal ? ' (settling)' : '');
      });
      return [
        MONTHS_LONG[Number(s.cohort.slice(5, 7)) - 1].slice(0, 3) + ' ' + s.cohort.slice(0, 4),
        String(s.creators),
        ...cells,
      ];
    }),
  };
}

/** Users and roles, with pending invites first. Admins only. */
export async function listUsers(): Promise<TableData> {
  await requireActor('admin');
  const rows = (await db().execute(sql`
    select u.id, u.name, u.email, u.role, u.last_active_at, u.deactivated_at,
      case u.role
        when 'admin' then 'All brands'
        when 'brand' then (select string_agg(b.name, ', ' order by b.name) from brand_members m join brands b on b.id = m.brand_id where m.user_id = u.id)
        else (select string_agg(distinct b.name, ', ') from creators c join campaign_creators cc on cc.creator_id = c.id
              join campaigns ca on ca.id = cc.campaign_id join brands b on b.id = ca.brand_id
              where c.user_id = u.id and cc.status = 'active')
      end as brands
    from users u
    order by u.last_active_at desc nulls last, u.name
    limit 2000`)) as unknown as {
    id: string;
    name: string;
    email: string;
    role: 'admin' | 'brand' | 'creator';
    last_active_at: Date | null;
    deactivated_at: Date | null;
    brands: string | null;
  }[];
  const pending = (await db().execute(sql`
    select i.id, coalesce(i.name, '') as name, i.email, i.kind, b.name as brand
    from invites i left join brands b on b.id = i.brand_id
    where i.accepted_at is null and i.revoked_at is null and i.expires_at > now() and i.campaign_id is null
      and not exists (select 1 from users u where u.email = i.email)
    order by i.created_at desc`)) as unknown as {
    id: string;
    name: string;
    email: string;
    kind: string;
    brand: string | null;
  }[];
  const ROLE = { admin: 'Admin', brand: 'Brand', creator: 'Creator' } as const;
  return {
    head: ['Name', 'Email', 'Role', 'Brand', 'Last active', 'Status', 'Id'],
    rows: [
      ...pending.map((i) => [
        i.name || i.email,
        i.email,
        i.kind === 'admin' ? 'Admin' : i.kind === 'brand-user' ? 'Brand' : 'Creator',
        i.kind === 'admin' ? 'All brands' : (i.brand ?? ''),
        'Not yet',
        'Invited',
        i.id,
      ]),
      ...rows.map((u) => [
        u.name,
        u.email,
        ROLE[u.role],
        u.brands ?? '',
        u.last_active_at ? ago(new Date(u.last_active_at)) : 'Not yet',
        u.deactivated_at ? 'Deactivated' : 'Active',
        u.id,
      ]),
    ],
  };
}

/** Amazon Ads sync by brand, failures first: the last good sync, the state and what to do. Admins only. Hidden: Id
    (what Retry now queues a sync for). */
export async function listSyncStatus(): Promise<TableData> {
  await requireActor('admin');
  const c = await clock();
  const rows = await rowsOf<{
    id: string;
    name: string;
    status: string | null;
    profile_id: string | null;
    last_good_sync_at: Date | null;
    last_error: string | null;
    invite_open: boolean;
    run_status: string | null;
    run_error: string | null;
  }>(sql`
    select b.id, b.name, ac.status, ac.profile_id, ac.last_good_sync_at, ac.last_error,
      exists (select 1 from invites i where i.brand_id = b.id and i.kind = 'brand-user' and i.accepted_at is null
              and i.revoked_at is null and i.expires_at > now()) as invite_open,
      r.status as run_status, r.error as run_error
    from brands b
    left join amazon_connections ac on ac.brand_id = b.id
    left join lateral (select status, error from sync_runs s where s.brand_id = b.id
      order by s.started_at desc limit 1) r on true
    where b.archived_at is null
    order by b.name`);
  const view = rows.map((r) => {
    let status: string;
    let message = '';
    let rank: number;
    if (r.status === 'failed') {
      status = 'Failed';
      message = r.run_error || r.last_error || 'The last sync failed. Figures are from the last good sync.';
      rank = 0;
    } else if (r.status === 'expired') {
      status = 'Expired';
      message = "Amazon didn't accept the connection. Ask the brand to reconnect Amazon Ads.";
      rank = 1;
    } else if (r.status === 'connected') {
      status = r.run_status === 'running' ? 'Syncing' : 'Connected';
      message = r.profile_id ? '' : 'Choose the advertiser profile to start syncing.';
      rank = 3;
    } else if (r.invite_open) {
      status = 'Invite sent';
      message = "The brand user hasn't accepted the invite yet.";
      rank = 2;
    } else {
      status = 'Not connected';
      message =
        r.status === 'disconnected'
          ? 'The brand disconnected Amazon Ads.'
          : "The brand hasn't connected Amazon Ads yet.";
      rank = 2;
    }
    const lastGood =
      r.status === 'connected' && r.last_good_sync_at
        ? ago(new Date(r.last_good_sync_at))
        : syncWhen(r.last_good_sync_at, c);
    return { rank, row: [r.name, lastGood, status, message, r.id] };
  });
  view.sort((a, b) => a.rank - b.rank);
  return { head: ['Brand', 'Last good sync', 'Status', 'Message', 'Id'], rows: view.map((v) => v.row) };
}

/** what each kind of background job is, in the admin's words */
const JOB_KIND_NAME: Record<string, string> = {
  'email.send': 'Emails',
  'discord.send': 'Discord notifications',
  'webhooks.deliver': 'Webhooks',
  'amazon.sync': 'Amazon Ads syncs',
  'amazon.links': 'Amazon tracking links',
  'amazon.links-brand': 'Amazon tracking links',
  'meta.sync': 'Instagram and Facebook syncs',
  'statements.recompute': 'Statement updates',
  'statements.notify': 'Statement emails',
  'reports.weekly': 'Weekly reports',
  'reports.monthly': 'Monthly reports',
};

/** Background jobs that ran out of retries in the last 14 days, by kind, newest first: emails, Discord
    notifications, webhooks and syncs that never went out would otherwise only show in the Worker's log. Admins only. */
export async function listFailedJobs(): Promise<TableData> {
  await requireActor('admin');
  const rows = await rowsOf<{ kind: string; n: number; last_at: Date; last_error: string | null }>(sql`
    select kind, count(*)::int as n, max(finished_at) as last_at,
      (array_agg(last_error order by finished_at desc nulls last))[1] as last_error
    from jobs
    where status = 'failed' and finished_at > now() - interval '14 days'
    group by kind
    order by max(finished_at) desc`);
  return {
    head: ['Job', 'Failed', 'Last failed', 'Last error'],
    rows: rows.map((r) => [
      JOB_KIND_NAME[r.kind] ?? r.kind,
      String(num(r.n)),
      ago(new Date(r.last_at)),
      r.last_error || 'No error was recorded.',
    ]),
  };
}

/** Creators by status across every brand: active, invited, and applications waiting for review. Admins only. */
export async function getCreatorCounts(): Promise<{ all: number; active: number; invited: number; applied: number }> {
  await requireActor('admin');
  const [r] = await rowsOf<{ active: number; inactive: number; invited: number; applied: number }>(sql`
    select
      (select count(*)::int from creators where status = 'active') as active,
      (select count(*)::int from creators where status = 'inactive') as inactive,
      (select count(*)::int from creators cr where cr.status = 'invited'
        or exists (select 1 from campaign_creators cc where cc.creator_id = cr.id and cc.status = 'invited')
          and not exists (select 1 from campaign_creators cc where cc.creator_id = cr.id and cc.status = 'active'))
        as invited,
      (select count(*)::int from applications where status in ('new', 'under-review')) as applied`);
  return {
    all: num(r?.active) + num(r?.inactive) + num(r?.invited) + num(r?.applied),
    active: num(r?.active),
    invited: num(r?.invited),
    applied: num(r?.applied),
  };
}

/** Campaigns that have creators on them, for the creators filter. Admins only. */
export async function listCampaignNamesWithCreators(): Promise<string[]> {
  await requireActor('admin');
  const rows = await rowsOf<{ name: string }>(sql`
    select distinct ca.name from campaigns ca
    where exists (select 1 from campaign_creators cc where cc.campaign_id = ca.id and cc.status = 'active')
    order by ca.name`);
  return rows.map((r) => r.name);
}

/** Live tracking links across every brand. Admins only. */
export async function countAllTrackingLinks(): Promise<number> {
  await requireActor('admin');
  const [r] = await rowsOf<{ n: number }>(sql`select count(*)::int as n from tracking_links where ended_at is null`);
  return num(r?.n);
}

/** The Invite creators dialog for a campaign: who to suggest, who is pre-picked, the default rates. Admins only. */
export async function getInviteDraft(campaignRef: string): Promise<InviteDraft> {
  await requireActor('admin');
  const camps = (await db().execute(sql`
    select c.id, c.slug, c.name, c.ends_on, b.name as brand
    from campaigns c join brands b on b.id = c.brand_id
    where c.status <> 'archived' and (c.ends_on is null or c.ends_on >= current_date)
    order by b.name, c.name`)) as unknown as {
    id: string;
    slug: string;
    name: string;
    ends_on: string | null;
    brand: string;
  }[];
  const withRates = await Promise.all(
    camps.map(async (c) => ({
      id: c.id,
      name: c.name,
      brand: c.brand,
      endsOn: c.ends_on ? shortDate(c.ends_on) : 'no end date',
      rates: await campaignRates(c.id),
    })),
  );
  const chosen = withRates.find((c, i) => camps[i].id === campaignRef || camps[i].slug === campaignRef) ?? withRates[0];
  const people = (await db().execute(sql`
    select cr.id, cr.name, coalesce(cr.handle, '') as handle, cr.photo_key,
      coalesce((select array_agg(ca.name order by ca.name) from campaign_creators cc join campaigns ca on ca.id = cc.campaign_id
                where cc.creator_id = cr.id and cc.status = 'active'), '{}') as campaigns
    from creators cr where cr.status in ('active', 'invited') order by cr.name limit 3000`)) as unknown as {
    id: string;
    name: string;
    handle: string;
    photo_key: string | null;
    campaigns: string[];
  }[];
  return {
    campaignId: chosen?.id,
    campaign: chosen?.name ?? 'No open campaigns',
    endsOn: chosen?.endsOn ?? '',
    rates: chosen?.rates ?? { manychat: 0, 'manychat-growth': 0, 'link-in-bio': 0, 'facebook-bio-button': 0 },
    campaigns: withRates,
    candidates: people.map((p) => ({
      id: p.id,
      name: p.name,
      handle: p.handle,
      photo: p.photo_key ?? undefined,
      campaigns: p.campaigns,
      picked: false,
    })),
  };
}

/** The admin overview across every brand: the reported month's creator earnings from the statements (last month
    while it is settling), the last 14 days of earnings, 30-day sales and clicks, sync health and what needs action.
    Admins only. */
export async function getAdminOverview(): Promise<AdminOverviewData> {
  await requireActor('admin');
  const c = await clock();
  const cal = await reportMonth(c);
  const settleFrom = addDays(c.lastFinal, 1);
  const windowFrom = addDays(c.today, -ATTRIBUTION_DAYS);
  const [[earn], [fig], days, [people], conns, [act], toLock] = await Promise.all([
    rowsOf<{ total: string; settling: string }>(sql`
      select coalesce(sum(total_cents), 0)::text as total,
        coalesce(sum(case when sales_base_cents > 0
          then round(commission_cents::numeric * settling_sales_cents / sales_base_cents) else 0 end), 0)::text
          as settling
      from statements where month = ${cal.month.first}::date`),
    rowsOf<{ final_sales: string; settling_sales: string; clicks: number }>(sql`
      select coalesce(sum(sales_cents) filter (where day <= ${c.lastFinal}::date), 0)::text as final_sales,
        coalesce(sum(sales_cents) filter (where day >= ${settleFrom}::date), 0)::text as settling_sales,
        coalesce(sum(clicks), 0)::int as clicks
      from all_daily_metrics where day between ${c.from30}::date and ${c.to}::date`),
    dailyTotals(windowFrom, c.to),
    rowsOf<{ active: number; all: number }>(sql`
      select count(*) filter (where status = 'active')::int as active, count(*)::int as all from creators`),
    rowsOf<{
      brand_id: string;
      brand: string;
      status: string;
      last_sync_at: Date | null;
      last_good_sync_at: Date | null;
    }>(sql`
      select ac.brand_id, b.name as brand, ac.status, ac.last_sync_at, ac.last_good_sync_at
      from amazon_connections ac join brands b on b.id = ac.brand_id
      where b.archived_at is null and ac.status in ('connected', 'failed')
      order by ac.last_sync_at desc nulls last, b.name`),
    rowsOf<{ applications: number; not_connected: number }>(sql`
      select (select count(*)::int from applications where status in ('new', 'under-review')) as applications,
        (select count(*)::int from brands b where b.archived_at is null and not exists (
          select 1 from amazon_connections ac where ac.brand_id = b.id and ac.status in ('connected', 'failed')
            and ac.profile_id is not null))
          as not_connected`),
    rowsOf<{ month: string; n: number }>(sql`
      select to_char(month, 'YYYY-MM') as month, count(*)::int as n from statements where status = 'approved'
      group by month order by month`),
  ]);
  const failedConns = conns.filter((x) => x.status === 'failed');
  const synced = conns.filter((x) => x.status === 'connected');
  const tz = c.settings.timezone;
  const when = (d: Date | null) => {
    if (!d) return 'never';
    const day = todayIn(tz, new Date(d));
    return day === c.today ? clockTime(new Date(d), tz) : dayLabel(day) + ' at ' + clockTime(new Date(d), tz);
  };
  // only a month whose lock day has come is ready: an approved November can't lock until after Dec 28
  let ready: { month: string; n: number } | null = null;
  for (const m of toLock) {
    const mc = await monthCalendar(m.month, { today: c.today, settings: c.settings });
    if (mc.lockReady) {
      ready = { month: m.month, n: num(m.n) };
      break;
    }
  }
  const f = failedConns[0];
  const byDay = new Map(days.map((d) => [d.day, num(d.earned) / 100]));
  return {
    month: monthWord(cal.month.key),
    earnings: num(earn?.total) / 100,
    settling: num(earn?.settling) / 100,
    lockAfter: cal.lockAfterLabel,
    windowValues: Array.from({ length: ATTRIBUTION_DAYS }, (_, k) => byDay.get(addDays(windowFrom, k)) ?? 0),
    sales: num(fig?.final_sales) / 100,
    salesSettling: num(fig?.settling_sales) / 100,
    clicks: num(fig?.clicks),
    creatorsActive: num(people?.active),
    creatorsAll: num(people?.all),
    failed: f
      ? { brand: f.brand, brandId: f.brand_id, failedAt: when(f.last_sync_at), lastGood: when(f.last_good_sync_at) }
      : null,
    synced: synced
      .slice(0, 3)
      .map((x) => ({ brand: x.brand, ago: x.last_sync_at ? ago(new Date(x.last_sync_at)) : 'never' })),
    syncedMore: Math.max(0, synced.length - 3),
    action: {
      applications: num(act?.applications),
      toLock: ready?.n ?? 0,
      toLockMonth: monthWord(ready?.month ?? shiftMonth(cal.month.key, -1)),
      toLockKey: ready?.month ?? shiftMonth(cal.month.key, -1),
      notConnected: num(act?.not_connected),
      failedSyncs: failedConns.length,
    },
  };
}

/** Statement months, newest first (up to 12), with counts by status; the screen opens on the newest month with
    statements to review, lock or pay. Admins only. */
export async function getStatementMonths(): Promise<StatementMonths> {
  await requireActor('admin');
  const c = await clock();
  const rows = await rowsOf<{ month: string; status: string; n: number }>(sql`
    select to_char(month, 'YYYY-MM') as month, status, count(*)::int as n from statements
    group by month, status order by month desc`);
  const keys = [...new Set(rows.map((r) => r.month))].slice(0, 12);
  const report = await reportMonth(c);
  if (!keys.length) keys.push(report.month.key);
  const months = await Promise.all(
    keys.map(async (m) => {
      const cal = await monthCalendar(m, { today: c.today, settings: c.settings });
      const counts: Record<StatementStatus, number> = { Settling: 0, Final: 0, Approved: 0, Locked: 0, Paid: 0 };
      for (const r of rows) if (r.month === m) counts[STATUS_LABEL[r.status]] += num(r.n);
      return {
        month: m,
        counts,
        settling: cal.status === 'open',
        lockReady: cal.lockReady,
        lockAfter: cal.lockAfterLabel,
      };
    }),
  );
  const review = months.find((m) => m.counts.Final + m.counts.Approved + m.counts.Locked > 0);
  const current = (review ?? months[0]).month;
  const settlingMonth = months.find((m) => m.settling);
  return {
    months,
    current,
    lockAfter: (settlingMonth ?? months.find((m) => m.month === current)!).lockAfter,
  };
}

/** a creator's own rules in force today, newest first (one per brand or campaign scope) */
async function rulesFor(
  creatorId: string | null,
  today: string,
): Promise<(CommissionRuleView & { creatorId: string })[]> {
  const rows = await rowsOf<{
    creator_id: string;
    creator: string;
    mc: number;
    mcg: number;
    lib: number;
    fb: number;
    retainer: number;
    scope: string;
  }>(sql`
    select distinct on (r.creator_id, r.brand_id, r.campaign_id) r.creator_id, cr.name as creator,
      concat_ws(', ', ca.name, b.name) as scope,
      r.rate_manychat_bps as mc, r.rate_manychat_growth_bps as mcg, r.rate_link_in_bio_bps as lib,
      r.rate_fb_bio_bps as fb, r.retainer_cents as retainer
    from commission_rules r join creators cr on cr.id = r.creator_id join brands b on b.id = r.brand_id
      left join campaigns ca on ca.id = r.campaign_id
    where r.creator_id is not null and r.effective_from <= ${today}::date
      ${creatorId ? sql`and r.creator_id = ${creatorId}::uuid` : sql``}
    order by r.creator_id, r.brand_id, r.campaign_id, r.effective_from desc`);
  return rows.map((r) => ({
    creatorId: r.creator_id,
    creator: r.creator,
    scope: r.scope,
    rates: { mc: num(r.mc) / 100, mcg: num(r.mcg) / 100, lib: num(r.lib) / 100, fb: num(r.fb) / 100 },
    retainer: num(r.retainer) / 100,
  }));
}

/** Every creator's own commission rule (one per creator: the newest in force), by name. Admins only. */
export async function listCommissionRules(): Promise<CommissionRuleView[]> {
  await requireActor('admin');
  const c = await clock();
  const seen = new Set<string>();
  return (await rulesFor(null, c.today))
    .filter((r) => (seen.has(r.creatorId) ? false : (seen.add(r.creatorId), true)))
    .map(({ creator, rates, retainer }) => ({ creator, rates, retainer }))
    .sort((a, b) => a.creator.localeCompare(b.creator));
}

/** A statement as the admin statement page shows and acts on it: the document, its workflow state, whether its
    figures changed since approval, and when its month may lock. */
export interface AdminStatementDoc extends StatementDoc {
  state: 'open' | 'final' | 'approved' | 'locked' | 'paid';
  changed: boolean;
  lockReady: boolean;
  finalAfter: string;
  creatorSlug: string;
}

/** One statement by its id, with the creator's other statements from the same brand still settling. Admins only;
    null when there is none. */
export async function getAdminStatementDocs(statementId: string): Promise<AdminStatementDoc[] | null> {
  await requireActor('admin');
  if (!isId(statementId)) return null;
  const [s] = await rowsOf<{ creator_id: string; brand_id: string }>(sql`
    select creator_id, brand_id from statements where id = ${statementId}::uuid`);
  if (!s) return null;
  const c = await clock();
  const rows = await rowsOf<{
    id: string;
    month: string;
    status: AdminStatementDoc['state'];
    creator_id: string;
    creator: string;
    slug: string;
    handle: string | null;
    brand: string;
    campaigns: string | null;
    sales_base: string;
    settling: string;
    retainer: string;
    total: string;
    final_through: string | null;
    changed: boolean;
    approved_at: Date | null;
    locked_at: Date | null;
    paid_on: string | null;
    payout_method: string | null;
    payout_ref: string | null;
  }>(sql`
    select st.id, to_char(st.month, 'YYYY-MM') as month, st.status, cr.id as creator_id, cr.name as creator, cr.slug,
      cr.handle, b.name as brand,
      (select string_agg(distinct ca.name, ', ') from campaign_creators cc join campaigns ca on ca.id = cc.campaign_id
        where cc.creator_id = cr.id and ca.brand_id = b.id) as campaigns,
      st.sales_base_cents::text as sales_base, st.settling_sales_cents::text as settling,
      st.retainer_cents::text as retainer, st.total_cents::text as total, st.final_through::text,
      (st.changed_since_approval is not null) as changed, st.approved_at, st.locked_at, st.paid_on::text,
      st.payout_method, st.payout_ref
    from statements st join creators cr on cr.id = st.creator_id join brands b on b.id = st.brand_id
    where st.id = ${statementId}::uuid
      or (st.creator_id = ${s.creator_id}::uuid and st.brand_id = ${s.brand_id}::uuid and st.status = 'open')
    order by (st.id = ${statementId}::uuid) desc, st.month desc`);
  const ids = rows.map((r) => r.id);
  const [lines, adjs] = await Promise.all([
    rowsOf<{
      statement_id: string;
      placement: PlacementKind | null;
      rate_bps: number;
      base: string;
      amount: string;
    }>(sql`
      select statement_id, placement, rate_bps, base_cents::text as base, amount_cents::text as amount
      from statement_lines where statement_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
      order by placement, rate_bps desc`),
    rowsOf<{ statement_id: string; kind: string; amount: string; note: string }>(sql`
      select statement_id, kind, amount_cents::text as amount, note from adjustments
      where statement_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
      order by created_at`),
  ]);
  const seenMonths = new Set<string>();
  const docs: AdminStatementDoc[] = [];
  for (const r of rows) {
    // one tab per month: the opened statement first
    if (seenMonths.has(r.month)) continue;
    seenMonths.add(r.month);
    const cal = await monthCalendar(r.month, { today: c.today, settings: c.settings });
    const m = parseMonth(r.month);
    const word = monthWord(r.month);
    const live = r.status === 'open' || r.status === 'final' || r.status === 'approved';
    docs.push({
      id: r.id,
      creatorId: r.creator_id,
      creatorSlug: r.slug,
      month: r.month,
      creatorName: r.creator,
      handle: r.handle ?? '',
      brand: r.brand,
      campaign: r.campaigns ?? '',
      status: live ? 'settling' : 'locked',
      state: r.status,
      changed: r.changed,
      lockReady: cal.lockReady,
      finalAfter: cal.finalAfterLabel,
      lockAfter: cal.lockAfterLabel,
      approvedOn: r.approved_at ? shortDate(r.approved_at) : undefined,
      lockedOn: r.locked_at ? shortDate(r.locked_at) : undefined,
      paidOn: r.paid_on ? shortDate(r.paid_on) : undefined,
      payoutMethod: r.payout_method ? (METHOD_LABEL[r.payout_method] as StatementDoc['payoutMethod']) : undefined,
      payoutRef: r.payout_ref ?? undefined,
      basis: {
        period: word + ' 1 to ' + Number(m.last.slice(8, 10)),
        finalThrough: r.final_through ? shortDate(r.final_through) : undefined,
        finalSales: (num(r.sales_base) - num(r.settling)) / 100,
        settlingSales: num(r.settling) / 100,
        notes: lines.some((l) => l.statement_id === r.id && !l.placement) ? [HIDDEN_LINKS_NOTE] : [],
      },
      lines: lines
        .filter((l) => l.statement_id === r.id)
        .map((l) => ({
          placement: l.placement,
          rate: l.rate_bps / 100,
          base: num(l.base) / 100,
          amount: num(l.amount) / 100,
        })),
      retainer: num(r.retainer) ? num(r.retainer) / 100 : undefined,
      adjustments: adjs
        .filter((a) => a.statement_id === r.id)
        .map((a) => ({
          label: (a.kind === 'refund' ? 'Refund adjustment' : 'Adjustment') + (a.note ? ', ' + a.note : ''),
          amount: num(a.amount) / 100,
        })),
      total: num(r.total) / 100,
    });
  }
  return docs;
}

/** Users across every role. Admins only. */
export async function countUsers(): Promise<number> {
  await requireActor('admin');
  const [r] = (await db().execute(sql`select count(*)::int as n from users`)) as unknown as { n: number }[];
  return r.n;
}

/** Who gets an email when a brand's sync fails. Admins only. */
export async function getSyncAlerts(): Promise<{ enabled: boolean; recipients: string[] }> {
  await requireActor('admin');
  return getSetting('sync-alerts');
}

/** Platform settings: Discord alerts (the webhook URL masked), white-label, subscription hook. Admins only. */
export async function getPlatformSettings(): Promise<PlatformSettings> {
  await requireActor('admin');
  const [discord, hook, whiteLabel, subs] = await Promise.all([
    getSetting('discord'),
    getSettingSecret('discord'),
    getSetting('white-label'),
    getSetting('subscriptions'),
  ]);
  return {
    discord: {
      webhookUrl: hook ? maskWebhook(hook) : '',
      onApplication: discord.onApplication,
      onStep: discord.onStep,
      onSyncFail: discord.onSyncFail,
    },
    whiteLabel,
    subscriptions: { endpointUrl: subs.endpointUrl },
  };
}

/** The Amazon Attribution publisher chosen for each placement, and Amazon's list to choose from (read through any
    connected brand). `publishers` is [] when no brand has connected yet, null when Amazon didn't answer. Creator
    links are only made for a placement once its publisher is chosen. Admins only. */
export async function getAmazonPublisherSettings(): Promise<{
  chosen: Record<PlacementKind, string>;
  publishers: { id: string; name: string }[] | null;
}> {
  await requireActor('admin');
  const setting = await getSetting('amazon');
  let publishers: { id: string; name: string }[] | null;
  try {
    // the Settings page shouldn't wait on Amazon's retries: past 8 seconds it says Amazon didn't answer
    const all = await Promise.race([
      listPublishers(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 8_000)),
    ]);
    // links use Amazon's non-macro template tag, so a macro-only publisher can't be used for them
    const usable = all.filter((p) => !p.macroEnabled);
    publishers = (usable.length ? usable : all).map((p) => ({ id: p.id, name: p.name }));
  } catch (err) {
    console.warn('[amazon] listing publishers for Settings failed: ' + (err instanceof Error ? err.name : 'unknown'));
    publishers = null;
  }
  return { chosen: setting.publishers, publishers };
}

/** What the two Discord messages look like, from the latest application and the latest creator onboarding. */
export async function getDiscordPreview(): Promise<DiscordPreview> {
  await requireActor('admin');
  const [app] = (await db().execute(sql`
    select full_name, handle, platform, placements from applications order by created_at desc limit 1`)) as unknown as {
    full_name: string;
    handle: string;
    platform: string;
    placements: PlacementKind[];
  }[];
  const [step] = (await db().execute(sql`
    select cr.name as creator, ca.name as campaign, b.name as brand,
      coalesce((select array_agg(p.placement::text) from creator_placements p where p.creator_id = cr.id), '{}') as placements
    from campaign_creators cc join creators cr on cr.id = cc.creator_id join campaigns ca on ca.id = cc.campaign_id
    join brands b on b.id = ca.brand_id
    where cc.status = 'active' order by cc.joined_at desc nulls last limit 1`)) as unknown as {
    creator: string;
    campaign: string;
    brand: string;
    placements: PlacementKind[];
  }[];
  return {
    application: app
      ? {
          name: app.full_name,
          handle: app.handle,
          accounts: [app.platform === 'instagram' ? 'Instagram' : 'Facebook'],
          placements: app.placements.map((p) => PLACEMENT_NAME[p]),
        }
      : { name: 'A new creator', handle: 'their.handle', accounts: ['Instagram'], placements: ['ManyChat'] },
    step: step
      ? {
          creator: step.creator,
          campaign: step.campaign,
          brand: step.brand,
          placements: step.placements.map((p) => PLACEMENT_NAME[p]),
        }
      : { creator: 'A creator', campaign: 'Your campaign', brand: 'Your brand', placements: ['ManyChat'] },
  };
}

/** the brand an admin screen shows when none is chosen: the first by name, or null when there are none yet */
export async function firstBrandRef(): Promise<string | null> {
  await requireActor('admin');
  const [r] = (await db().execute(
    sql`select slug from brands where archived_at is null order by name limit 1`,
  )) as unknown as { slug: string }[];
  return r?.slug ?? null;
}

const REQUEST_STATUS = { new: 'New', contacted: 'Contacted', approved: 'Brand added', declined: 'Declined' } as const;
const REGISTRY = { enrolled: 'Enrolled', vendor: 'Vendor', 'not-yet': 'Not yet', 'not-sure': 'Not sure' } as const;

export interface AccessRequestRow {
  id: string;
  name: string;
  email: string;
  company: string;
  kind: 'Brand' | 'Agency';
  registry: string;
  requested: string;
  status: (typeof REQUEST_STATUS)[keyof typeof REQUEST_STATUS];
}

/** Brands and agencies asking for access (the public Request access form), newest first. Admins only. */
export async function listAccessRequests(): Promise<AccessRequestRow[]> {
  await requireActor('admin');
  const rows = (await db().execute(sql`
    select id, name, work_email, coalesce(company_name, '') as company, kind, brand_registry, status, created_at
    from access_requests order by created_at desc limit 500`)) as unknown as {
    id: string;
    name: string;
    work_email: string;
    company: string;
    kind: 'brand' | 'agency';
    brand_registry: keyof typeof REGISTRY;
    status: keyof typeof REQUEST_STATUS;
    created_at: Date | string;
  }[];
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    email: r.work_email,
    company: r.company,
    kind: r.kind === 'agency' ? 'Agency' : 'Brand',
    registry: REGISTRY[r.brand_registry] ?? r.brand_registry,
    requested: shortDate(r.created_at),
    status: REQUEST_STATUS[r.status],
  }));
}

/** one request, to fill in Add brand from it */
export async function getAccessRequest(id: string): Promise<AccessRequestRow | null> {
  if (!isId(id)) return null;
  return (await listAccessRequests()).find((r) => r.id === id) ?? null;
}
