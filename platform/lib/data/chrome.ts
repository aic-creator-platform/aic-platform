/* AIC Creator Platform: queries behind the app chrome (sidebar, top bar, search suggestions, notifications, account)
   for each role. The person comes from the session (the viewer); counts, campaigns and sync state come from the
   database, scoped to what the viewer may see: admins everything, a brand user the brand they are viewing, a
   creator their own record. */
import 'server-only';
import { sql } from 'drizzle-orm';
import { db } from '@/lib/server/db';
import { ago, shortDate } from '@/lib/server/display';
import { initialsOf } from '@/lib/server/me';
import { findBrand } from '@/lib/server/team';
import { activeBrandId, canSeeBrand, requireActor, type Viewer } from '@/lib/server/viewer';
import { getReportingPeriod } from './public';
import { ROUTES, creatorCampaignRoute } from '@/lib/routes';
import type { AdminChromeData, BrandChromeData, ChromeNote, CreatorChromeData, SuggestGroup } from '@/lib/types';

/** the photo a creator without their own shows in the chrome (a licensed stock portrait) */
const FALLBACK_PHOTO = 'creators/creator-gimbal-grey-square.jpg';

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "Live", "Scheduled", "Ended" or "Draft", as the campaign lists say it */
function campaignState(status: string, startsOn: string, endsOn: string | null, today: string): string {
  if (status === 'draft') return 'Draft';
  if (startsOn > today) return 'Scheduled';
  if (endsOn && endsOn < today) return 'Ended';
  return 'Live';
}

const lastSync = (d: Date | string | null | undefined) => (d ? ago(new Date(d)) : 'never');

/** The signed-in person's notifications, newest first (the latest 20). Every role sees only their own. The role
    is kept for the callers; an admin viewing a brand's screens sees their own notifications there too. */
export async function listNotifications(_role: 'admin' | 'brand' | 'creator'): Promise<ChromeNote[]> {
  const v = await requireActor();
  return notesFor(v);
}

async function notesFor(v: Viewer): Promise<ChromeNote[]> {
  const rows = (await db().execute(sql`
    select title, body, href, read_at is null as unread
    from notifications
    where user_id = ${v.userId}::uuid
    order by created_at desc
    limit 20`)) as unknown as { title: string; body: string; href: string; unread: boolean }[];
  /* hrefs are written by our own code; anything that isn't a path on this site is dropped to the home page */
  return rows.map((n) => ({
    title: n.title,
    body: n.body,
    href: n.href.startsWith('/') && !n.href.startsWith('//') ? n.href : '/',
    unread: n.unread,
  }));
}

/** The admin chrome: the signed-in admin, the brand switcher, sidebar counts, sync state, search suggestions. */
export async function getAdminChrome(): Promise<AdminChromeData> {
  const v = await requireActor('admin');
  const [counts, brands, campaigns, topCreators, notes] = await Promise.all([
    db().execute(sql`
      select
        (select count(*)::int from brands where archived_at is null) as brands,
        (select count(*)::int from creators) as creators,
        (select count(*)::int from applications where status in ('new', 'under-review')) as applications,
        (select count(*)::int from access_requests where status = 'new') as requests,
        (select count(*)::int from campaigns c join brands b on b.id = c.brand_id
          where c.status <> 'archived' and b.archived_at is null) as campaigns,
        (select count(*)::int from tracking_links) as links,
        (select count(*)::int from amazon_connections ac join brands b on b.id = ac.brand_id
          where ac.status = 'failed' and b.archived_at is null) as failed,
        (select max(last_sync_at) from amazon_connections) as synced_at,
        current_date::text as today`),
    db().execute(sql`
      select b.name, b.slug, ac.status,
        (select count(*)::int from campaigns c where c.brand_id = b.id and c.status <> 'archived') as campaigns
      from brands b left join amazon_connections ac on ac.brand_id = b.id
      where b.archived_at is null
      order by b.name`),
    db().execute(sql`
      select c.id, c.name, b.name as brand, c.status, c.starts_on::text as starts_on, c.ends_on::text as ends_on
      from campaigns c join brands b on b.id = c.brand_id
      where c.status <> 'archived' and b.archived_at is null
      order by b.name, c.name`),
    db().execute(sql`
      select cr.name, cr.slug, cr.handle, coalesce(sum(m.clicks), 0)::int as clicks
      from creators cr
      left join all_daily_metrics m on m.creator_id = cr.id and m.day > current_date - 30
      group by cr.id
      order by clicks desc, cr.name
      limit 3`),
    notesFor(v),
  ]);
  const c = (
    counts as unknown as {
      brands: number;
      creators: number;
      applications: number;
      requests: number;
      campaigns: number;
      links: number;
      failed: number;
      synced_at: Date | string | null;
      today: string;
    }[]
  )[0];
  const brandRows = brands as unknown as { name: string; slug: string; status: string | null; campaigns: number }[];
  const campaignRows = campaigns as unknown as {
    id: string;
    name: string;
    brand: string;
    status: string;
    starts_on: string;
    ends_on: string | null;
  }[];
  const creatorRows = topCreators as unknown as { name: string; slug: string; handle: string | null; clicks: number }[];
  const ADS: Record<string, string> = {
    connected: 'Connected',
    failed: 'Sync failed',
    expired: 'Connection expired',
    disconnected: 'Not connected',
  };
  const suggest: SuggestGroup[] = [
    {
      label: 'Brands',
      items: brandRows.slice(0, 3).map((b) => ({
        group: 'Brands',
        title: b.name,
        sub:
          (b.status ? ADS[b.status] : 'Not connected') +
          (b.campaigns ? ', ' + b.campaigns + (b.campaigns === 1 ? ' campaign' : ' campaigns') : ''),
        href: ROUTES.adminBrands + '/' + b.slug,
      })),
    },
    {
      label: 'Creators',
      items: creatorRows.map((p) => ({
        group: 'Creators',
        title: p.name,
        sub: p.handle ? '@' + p.handle.replace(/^@/, '') : '',
        href: ROUTES.adminCreators + '/' + p.slug,
      })),
    },
  ].filter((g) => g.items.length > 0);
  return {
    me: { name: v.name, sub: v.email, initials: initialsOf(v.name) },
    brands: brandRows.map((b) => ({ name: b.name, href: ROUTES.adminBrands + '/' + b.slug })),
    campaigns: campaignRows.map((r) => ({
      name: r.name,
      brand: r.brand,
      status: campaignState(r.status, r.starts_on, r.ends_on, c.today),
      href: ROUTES.adminCampaigns + '/' + r.id,
    })),
    counts: {
      brands: c.brands,
      creators: c.creators,
      applications: c.applications,
      requests: c.requests,
      campaigns: c.campaigns,
      links: c.links,
    },
    failedSyncs: c.failed,
    syncedAgo: lastSync(c.synced_at),
    suggest,
    notes,
  };
}

/** The brand the brand chrome shows: the one passed when it is a brand id the viewer may see, else the brand they
    are viewing (their picker's choice). A slug is not honoured: the layouts still pass a stand-in slug, which must
    not override the picker. Null when there is none. */
async function brandInScope(v: Viewer, ref: string): Promise<string | null> {
  if (UUID.test(ref)) {
    const found = await findBrand(ref);
    if (found && canSeeBrand(v, found.id)) return found.id;
  }
  return activeBrandId(v);
}

/** The brand chrome: workspace, counts, campaigns, sync, search suggestions, the signed-in person. Brand users see
    their own brand; admins the brand they opened "as admin". */
export async function getBrandChrome(brandId: string): Promise<BrandChromeData> {
  const v = await requireActor('admin', 'brand');
  const [id, period, notes] = await Promise.all([brandInScope(v, brandId), getReportingPeriod(), notesFor(v)]);
  const me = { name: v.name, sub: '', initials: initialsOf(v.name) };
  if (!id) {
    return {
      brand: { name: 'No brand yet', initials: '?' },
      counts: { campaigns: 0, creators: 0, links: 0 },
      campaigns: [],
      syncedAgo: 'never',
      suggest: [],
      notes,
      me,
      days: period.days,
      finalDays: period.finalDays,
    };
  }
  const [head, campaigns, top] = await Promise.all([
    db().execute(sql`
      select b.name, b.initials, ac.last_sync_at,
        (select count(distinct cc.creator_id)::int from campaign_creators cc join campaigns c on c.id = cc.campaign_id
          where c.brand_id = b.id and cc.status = 'active') as creators,
        (select count(*)::int from tracking_links l where l.brand_id = b.id) as links
      from brands b left join amazon_connections ac on ac.brand_id = b.id
      where b.id = ${id}::uuid`),
    db().execute(sql`
      select c.slug, c.name, c.ends_on::text as ends_on,
        (select count(*)::int from campaign_creators cc where cc.campaign_id = c.id and cc.status = 'active') as creators
      from campaigns c
      where c.brand_id = ${id}::uuid and c.status <> 'archived'
      order by c.starts_on desc, c.name`),
    db().execute(sql`
      select cr.name, cr.handle, coalesce(sum(m.sales_cents), 0)::bigint as sales
      from creators cr
      left join all_daily_metrics m on m.creator_id = cr.id and m.brand_id = ${id}::uuid and m.day > current_date - 30
      where exists (select 1 from tracking_links l where l.creator_id = cr.id and l.brand_id = ${id}::uuid)
      group by cr.id
      order by sales desc, cr.name
      limit 3`),
  ]);
  const b = (
    head as unknown as {
      name: string;
      initials: string;
      last_sync_at: Date | string | null;
      creators: number;
      links: number;
    }[]
  )[0];
  const rows = campaigns as unknown as { slug: string; name: string; ends_on: string | null; creators: number }[];
  const people = top as unknown as { name: string; handle: string | null }[];
  const campaignList = rows.map((c) => ({
    id: c.slug,
    name: c.name,
    creators: c.creators,
    endsOn: c.ends_on ? shortDate(c.ends_on) : 'no end date',
  }));
  const suggest: SuggestGroup[] = [
    {
      label: 'Campaigns',
      items: campaignList.map((c) => ({
        group: 'Campaigns',
        title: c.name,
        sub: c.creators + (c.creators === 1 ? ' creator' : ' creators') + ', ends ' + c.endsOn,
        href: ROUTES.brandCampaigns + '#' + slug(c.name),
      })),
    },
    {
      label: 'Top creators',
      items: people.map((p) => {
        const handle = (p.handle ?? '').replace(/^@/, '');
        return {
          group: 'Creators',
          title: p.name,
          sub: handle ? '@' + handle : '',
          href: ROUTES.brandCreators + (handle ? '#' + handle.toLowerCase().replace(/[^a-z0-9.]+/g, '') : ''),
        };
      }),
    },
  ].filter((g) => g.items.length > 0);
  return {
    brand: { name: b?.name ?? 'Brand', initials: b?.initials ?? '?' },
    counts: { campaigns: campaignList.length, creators: b?.creators ?? 0, links: b?.links ?? 0 },
    campaigns: campaignList,
    syncedAgo: lastSync(b?.last_sync_at),
    suggest,
    notes,
    me: { ...me, sub: b?.name ?? '' },
    days: period.days,
    finalDays: period.finalDays,
  };
}

/** The creator chrome: workspace, link count, campaigns and invites, the signed-in creator. A creator sees their
    own; an admin may open a creator by id or slug. */
export async function getCreatorChrome(creatorId: string): Promise<CreatorChromeData> {
  const v = await requireActor('admin', 'creator');
  let id: string | null = null;
  if (v.role === 'creator') id = v.creatorId;
  else if (creatorId) {
    const [c] = (await db().execute(
      UUID.test(creatorId)
        ? sql`select id from creators where id = ${creatorId}::uuid`
        : sql`select id from creators where slug = ${creatorId}`,
    )) as unknown as { id: string }[];
    id = c?.id ?? null;
  }
  const notes = await notesFor(v);
  if (!id) {
    return {
      me: { name: v.name, sub: '', initials: initialsOf(v.name), photo: FALLBACK_PHOTO },
      linkCount: 0,
      campaigns: [],
      syncedAgo: 'never',
      notes,
    };
  }
  const [who, enrolled] = await Promise.all([
    db().execute(sql`
      select cr.name, cr.handle, cr.photo_key,
        (select count(*)::int from tracking_links l where l.creator_id = cr.id and l.ended_at is null) as links,
        (select max(ac.last_sync_at) from tracking_links l join amazon_connections ac on ac.brand_id = l.brand_id
          where l.creator_id = cr.id) as synced_at
      from creators cr where cr.id = ${id}::uuid`),
    db().execute(sql`
      select c.slug, c.name, b.name as brand, c.ends_on::text as ends_on, cc.status
      from campaign_creators cc
      join campaigns c on c.id = cc.campaign_id
      join brands b on b.id = c.brand_id
      where cc.creator_id = ${id}::uuid and cc.status in ('active', 'invited') and c.status <> 'archived'
        and (cc.status = 'invited' or c.ends_on is null or c.ends_on >= current_date)
      order by cc.status, c.ends_on nulls last, c.name`),
  ]);
  const me = (
    who as unknown as {
      name: string;
      handle: string | null;
      photo_key: string | null;
      links: number;
      synced_at: Date | string | null;
    }[]
  )[0];
  const rows = enrolled as unknown as {
    slug: string;
    name: string;
    brand: string;
    ends_on: string | null;
    status: 'active' | 'invited';
  }[];
  const name = me?.name ?? v.name;
  const handle = (me?.handle ?? '').replace(/^@/, '');
  return {
    me: { name, sub: handle ? '@' + handle : '', initials: initialsOf(name), photo: me?.photo_key ?? FALLBACK_PHOTO },
    linkCount: me?.links ?? 0,
    campaigns: [
      ...rows
        .filter((r) => r.status === 'active')
        .map((r) => ({
          name: r.name,
          sub: r.brand + ', ends ' + (r.ends_on ? shortDate(r.ends_on) : 'no end date'),
          href: creatorCampaignRoute(r.slug),
        })),
      ...rows
        .filter((r) => r.status === 'invited')
        .map((r) => ({ name: r.name, sub: r.brand + ', invite', href: creatorCampaignRoute(r.slug) })),
    ],
    syncedAgo: lastSync(me?.synced_at),
    notes,
  };
}
