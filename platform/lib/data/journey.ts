/* AIC Creator Platform: queries behind the creator journey: campaign pages and briefs, the Home KPI row and setup
   checklist, Instagram and Facebook connections, and reusable invite links. Campaigns, briefs, links and figures
   come from the database through the same helpers as creator.ts, so Home, Links, Campaigns and the placement
   figures agree. Only the signed-in creator's own campaigns are ever listed or opened (an admin may open any).
   Instagram and Facebook (connections, Accounts) come from the logins and accounts read through Meta
   (lib/server/meta). */
import 'server-only';
import { eq, sql } from 'drizzle-orm';
import { brands, campaigns } from '@/db/schema';
import { creatorCampaignRoute } from '@/lib/routes';
import { db } from '@/lib/server/db';
import { ago, longDate, productPhoto, shortDate } from '@/lib/server/display';
import { isUuid } from '@/lib/server/money/sqlx';
import { campaignRates, creatorCampaignRates } from '@/lib/server/rates';
import { getViewer, requireActor } from '@/lib/server/viewer';
import {
  addCreatorTally,
  creatorEnrolment,
  creatorEnrolments,
  creatorFor,
  creatorLinks,
  creatorMoneyDay,
  creatorPercentRates,
  creatorRateDay,
  creatorRuleBook,
  creatorTallyOf,
  creatorUnsplit,
  creatorWindowFigures,
  creatorWindowUnsplit,
  emptyCreatorTally,
  listCreatorLinkGroups,
  priceCreatorLinks,
  type CreatorEnrolment,
  type CreatorLinkGroupView,
  type CreatorRecord,
  type CreatorTally,
} from './creator';
import type {
  AccountEvent,
  CampaignBrief,
  CreatorAccounts,
  CreatorCampaign,
  CreatorKpis,
  InviteLink,
  PlacementKind,
  SocialConnection,
} from '@/lib/types';

const round2 = (n: number) => Math.round(n * 100) / 100;
const dollars = (cents: number) => round2(cents / 100);

async function signedInCreator(key: string): Promise<CreatorRecord> {
  const c = await creatorFor(key);
  if (!c) throw new Error('no creator');
  return c;
}

/* ---- Briefs ---- */

/** the stock product photos' file sizes (public/images/products), for the Files list */
const PHOTO_SIZE: Record<string, string> = {
  'products/product-amber-dropper.jpg': '30 KB',
  'products/product-black-jar.jpg': '25 KB',
  'products/product-capsule-bottle.jpg': '35 KB',
  'products/product-frosted-jar.jpg': '40 KB',
  'products/product-serum-gift-set.jpg': '233 KB',
};

type BriefSource = Pick<
  CreatorEnrolment,
  | 'key'
  | 'campaignId'
  | 'name'
  | 'brand'
  | 'startsOn'
  | 'endsOn'
  | 'productName'
  | 'productImageKey'
  | 'brief'
  | 'dos'
  | 'donts'
  | 'deliverables'
>;

/** a campaign's dates as one line: "Oct 6 to Dec 31", or "From Nov 17" with no end date */
export function campaignDatesLine(b: Pick<CampaignBrief, 'startsOn' | 'endsOn'>): string {
  return b.endsOn ? b.startsOn + ' to ' + b.endsOn : 'From ' + b.startsOn;
}

/** The "Brief and rules" download: the campaign's brief, rules and deliverables as plain text. */
export function campaignBriefText(b: CampaignBrief): string {
  return [
    b.name + ', ' + b.brand,
    b.product.name + '. ' + campaignDatesLine(b) + '.',
    '',
    'Brief',
    b.brief,
    '',
    'Do',
    ...b.dos.map((d) => '- ' + d),
    '',
    "Don't",
    ...b.donts.map((d) => '- ' + d.replace(/^Don['’]t /, '')),
    '',
    'What to post',
    ...b.deliverables.map((d) => '- ' + d),
    '',
  ].join('\n');
}

function briefOf(e: BriefSource, rates: Record<PlacementKind, number>, retainerCents: number): CampaignBrief {
  const photo = productPhoto(e.productImageKey, e.campaignId);
  const b: CampaignBrief = {
    id: e.key,
    campaignId: e.campaignId,
    name: e.name,
    brand: e.brand,
    startsOn: shortDate(e.startsOn),
    endsOn: e.endsOn ? shortDate(e.endsOn) : '',
    product: { src: photo, alt: e.productName, name: e.productName },
    brief: e.brief,
    dos: e.dos,
    donts: e.donts,
    deliverables: e.deliverables,
    assets: [],
    rates,
    retainer: retainerCents > 0 ? retainerCents / 100 : undefined,
  };
  const kb = Math.max(1, Math.ceil(new TextEncoder().encode(campaignBriefText(b)).length / 1024));
  b.assets = [
    // the product photo only when the campaign has one of its own
    ...(PHOTO_SIZE[photo]
      ? [{ name: 'Product photo', kind: 'JPG', size: PHOTO_SIZE[photo], href: '/images/' + photo }]
      : /^https:\/\//.test(photo)
        ? [{ name: 'Product photo', kind: 'Image', size: 'Link', href: photo }]
        : []),
    { name: 'Brief and rules', kind: 'TXT', size: kb + ' KB', href: creatorCampaignRoute(e.key) + '/brief' },
  ];
  return b;
}

/** The brief with this creator's rates (creatorCampaignRates: their own terms included) and monthly retainer; an
    ended campaign shows what it paid on its last day. */
async function briefFor(creatorId: string, e: CreatorEnrolment): Promise<CampaignBrief> {
  const [d, book] = await Promise.all([creatorMoneyDay(), creatorRuleBook(creatorId)]);
  const day = creatorRateDay(e, d.today);
  const rates =
    day === d.today
      ? await creatorCampaignRates(creatorId, e.campaignId)
      : creatorPercentRates(book, creatorId, e, day);
  const retainer = book.retainerFor({
    creatorId,
    brandId: e.brandId,
    firstDay: day,
    activeCampaignIds: [e.campaignId],
  });
  return briefOf(e, rates, retainer.cents);
}

/** A campaign's brief with the signed-in creator's rates and retainer, for one of their own campaigns (an admin
    may read any campaign's, with its headline rates). Undefined for anything else. */
export async function getCampaignBrief(campaignId: string): Promise<CampaignBrief | undefined> {
  const v = await getViewer();
  if (v?.role === 'creator' && v.creatorId) {
    const e = await creatorEnrolment(v.creatorId, campaignId);
    return e ? briefFor(v.creatorId, e) : undefined;
  }
  if (v?.role !== 'admin' || !isUuid(campaignId)) return undefined;
  const [c] = await db()
    .select({
      campaignId: campaigns.id,
      name: campaigns.name,
      brand: brands.name,
      startsOn: campaigns.startsOn,
      endsOn: campaigns.endsOn,
      productName: campaigns.productName,
      productImageKey: campaigns.productImageKey,
      brief: campaigns.brief,
      dos: campaigns.dos,
      donts: campaigns.donts,
      deliverables: campaigns.deliverables,
      retainerCents: campaigns.retainerCents,
    })
    .from(campaigns)
    .innerJoin(brands, eq(brands.id, campaigns.brandId))
    .where(eq(campaigns.id, campaignId))
    .limit(1);
  if (!c) return undefined;
  return briefOf({ ...c, key: c.campaignId }, await campaignRates(c.campaignId), c.retainerCents);
}

/* ---- Campaigns ---- */

/** One campaign on the creator's screens; `waiting` says why a live campaign has no links yet. */
export type CreatorCampaignView = Omit<CreatorCampaign, 'links'> & {
  links: CreatorLinkGroupView['links'];
  waiting?: string;
};

const perfOf = (period: string, t: CreatorTally): NonNullable<CreatorCampaign['perf']> => ({
  period,
  clicks: t.clicks,
  orders: t.orders,
  ordersSettling: t.ordersSettling,
  sales: dollars(t.sales),
  salesSettling: dollars(t.salesSettling),
  commission: dollars(t.commission),
  commissionSettling: dollars(t.commissionSettling),
  salesNoLink: dollars(t.salesNoLink),
});

/** The addresses of the creator's campaigns on their screens. */
export async function listCreatorCampaignIds(creatorId: string): Promise<string[]> {
  const c = await signedInCreator(creatorId);
  return (await creatorEnrolments(c.id)).filter((e) => e.phase).map((e) => e.key);
}

/** The creator's campaigns: live, then invited, then ended, each with its brief, their links and how it is doing
    for them. Live: the 30 days to yesterday (the Home and Links figures). Ended: the whole campaign. */
export async function listCreatorCampaigns(creatorId: string): Promise<CreatorCampaignView[]> {
  const c = await signedInCreator(creatorId);
  const [d, ens, links, w, extra, groups] = await Promise.all([
    creatorMoneyDay(),
    creatorEnrolments(c.id),
    creatorLinks(c.id),
    creatorWindowFigures(c.id),
    creatorWindowUnsplit(c.id),
    listCreatorLinkGroups(c.id),
  ]);
  /* a campaign's links plus what Amazon reports for the creator there but not for any one link */
  const withUnsplit = (t: CreatorTally, more: Map<string, CreatorTally>, campaignId: string) =>
    addCreatorTally(t, more.get(campaignId) ?? emptyCreatorTally());
  const range = shortDate(d.from) + ' to ' + shortDate(d.to);
  const out: CreatorCampaignView[] = [];
  for (const phase of ['live', 'invited', 'ended'] as const) {
    for (const e of ens.filter((x) => x.phase === phase)) {
      const brief = await briefFor(c.id, e);
      const g = groups.find((x) => x.campaignId === e.key);
      const mine = links.filter((l) => l.campaignId === e.campaignId);
      let perf: CreatorCampaign['perf'] = null;
      if (phase === 'live')
        perf = perfOf(
          'Last 30 days, ' + range,
          withUnsplit(creatorTallyOf(w, new Set(mine.map((l) => l.id))), extra, e.campaignId),
        );
      else if (phase === 'ended')
        perf = perfOf(
          'Whole campaign, ' + campaignDatesLine(brief),
          withUnsplit(
            creatorTallyOf(await priceCreatorLinks(c.id, mine, null, d.to)),
            await creatorUnsplit(c.id, null, d.to),
            e.campaignId,
          ),
        );
      out.push({ ...brief, status: phase, links: g?.links ?? [], waiting: g?.waiting, perf });
    }
  }
  return out;
}

/** One of the creator's campaigns, by its address on their screens (slug, or id). */
export async function getCreatorCampaign(
  creatorId: string,
  campaignId: string,
): Promise<CreatorCampaignView | undefined> {
  const c = await signedInCreator(creatorId);
  const e = await creatorEnrolment(c.id, campaignId);
  if (!e) return undefined;
  return (await listCreatorCampaigns(c.id)).find((x) => x.id === e.key);
}

/** The Home KPI row: clicks, orders, attributed sales and commission over the 30 days to yesterday, across every
    link the creator has, each with its settling part. Clicks, orders and sales include what Amazon reports for the
    creator but not for any one link yet; commission on that part waits for the link, as each has its own rate. */
export async function getCreatorKpis(creatorId: string): Promise<CreatorKpis> {
  const c = await signedInCreator(creatorId);
  const [d, w, extra] = await Promise.all([creatorMoneyDay(), creatorWindowFigures(c.id), creatorWindowUnsplit(c.id)]);
  const t = creatorTallyOf(w);
  for (const x of extra.values()) addCreatorTally(t, x);
  return {
    ...perfOf('', t),
    clicksNoLink: t.clicksNoLink,
    period: 'Last 30 days',
    range: shortDate(d.from) + ' to ' + shortDate(d.to),
  };
}

/* ---- Instagram and Facebook, read through Meta (lib/server/meta) ---- */

type LoginRow = {
  id: string;
  kind: 'instagram' | 'facebook';
  name: string;
  status: 'connected' | 'expired' | 'revoked';
  connected_at: Date;
  last_read_at: Date | null;
  expired_at: Date | null;
};
type AccountRow = {
  id: string;
  login_id: string;
  platform: 'instagram' | 'facebook';
  name: string;
  followers: number;
  updated_at: Date;
  views30: string | number;
  videos30: number;
};

const PLATFORM = { instagram: 'Instagram', facebook: 'Facebook' } as const;

/** the creator's logins (not the disconnected ones) and the accounts read through them, with the last 30 days */
async function socialOf(creatorId: string): Promise<{ logins: LoginRow[]; accounts: AccountRow[] }> {
  const from = new Date(Date.now() - 30 * 86_400_000);
  const fromDay = from.toISOString().slice(0, 10);
  const [logins, accounts] = await Promise.all([
    db().execute(sql`
      select id, kind, name, status, connected_at, last_read_at, expired_at from meta_logins
      where creator_id = ${creatorId} and status in ('connected', 'expired')
      order by connected_at`) as unknown as Promise<LoginRow[]>,
    db().execute(sql`
      with p as (
        select po.account_id,
          count(*) filter (where po.posted_at >= ${from.toISOString()}::timestamptz)::int as videos30,
          coalesce(sum(greatest(coalesce(last.views, 0) - coalesce(base.views, 0), 0)), 0)::bigint as views30
        from social_posts po
        left join lateral (select d.views from social_post_days d where d.post_id = po.id
          order by d.day desc limit 1) last on true
        left join lateral (select d.views from social_post_days d where d.post_id = po.id and d.day < ${fromDay}::date
          order by d.day desc limit 1) base on true
        where po.creator_id = ${creatorId}
        group by po.account_id
      )
      select a.id, a.login_id, a.platform, a.name, a.followers, a.updated_at,
        coalesce(p.views30, 0) as views30, coalesce(p.videos30, 0) as videos30
      from social_accounts a
      join meta_logins l on l.id = a.login_id and l.status in ('connected', 'expired')
      left join p on p.account_id = a.id
      where a.creator_id = ${creatorId} and a.active
      order by a.platform desc, a.followers desc`) as unknown as Promise<AccountRow[]>,
  ]);
  // raw queries hand timestamps back as text
  const when = (d: Date | string | null) => (d === null ? null : new Date(d));
  return {
    logins: logins.map((l) => ({
      ...l,
      connected_at: when(l.connected_at)!,
      last_read_at: when(l.last_read_at),
      expired_at: when(l.expired_at),
    })),
    accounts,
  };
}

/** The creator's Instagram and Facebook connections (Profile, the admin creator page): for each platform, the
    account read through a working login, else the one whose login expired, else not connected. */
export async function listCreatorConnections(creatorId: string): Promise<SocialConnection[]> {
  const c = await signedInCreator(creatorId);
  const { logins, accounts } = await socialOf(c.id);
  const loginOf = (a: AccountRow) => logins.find((l) => l.id === a.login_id);
  const pick = (platform: 'instagram' | 'facebook'): SocialConnection => {
    const mine = accounts.filter((a) => a.platform === platform);
    const live = mine.find((a) => loginOf(a)?.status === 'connected');
    const a = live ?? mine[0];
    if (!a) return { platform: PLATFORM[platform], status: 'not-connected' };
    const l = loginOf(a);
    const ig = accounts.find((x) => x.platform === 'instagram' && x.login_id === a.login_id);
    return {
      platform: PLATFORM[platform],
      status: live ? 'connected' : 'expired',
      handle: platform === 'instagram' ? a.name : (ig?.name ?? l?.name),
      page: platform === 'facebook' ? a.name : undefined,
      followers: a.followers,
      syncedAgo: live ? ago(l?.last_read_at ?? l?.connected_at) : l?.expired_at ? shortDate(l.expired_at) : undefined,
    };
  };
  return [pick('instagram'), pick('facebook')];
}

/** Handles of creators with an expired Instagram or Facebook login and no working one (the admin creators filter).
    Admins only. */
export async function listExpiredConnectionHandles(): Promise<string[]> {
  await requireActor('admin');
  const rows = (await db().execute(sql`
    select distinct coalesce('@' || nullif(cr.handle, ''), a.name) as handle
    from meta_logins l
    join creators cr on cr.id = l.creator_id
    left join social_accounts a on a.login_id = l.id and a.platform = 'instagram'
    where l.status = 'expired'
      and not exists (select 1 from meta_logins x where x.creator_id = l.creator_id and x.status = 'connected')`)) as unknown as {
    handle: string | null;
  }[];
  return rows.map((r) => r.handle).filter((h): h is string => !!h);
}

/** The Home setup checklist: connect an account, join a campaign, get your links. */
export async function getCreatorSetup(
  creatorId: string,
): Promise<{ key: 'connect' | 'join' | 'links'; label: string; done: boolean; fix?: string; href: string }[]> {
  const c = await signedInCreator(creatorId);
  const [connections, groups] = await Promise.all([listCreatorConnections(c.id), listCreatorLinkGroups(c.id)]);
  const expired = connections.filter((x) => x.status === 'expired');
  const connected = connections.some((x) => x.status === 'connected');
  const live = groups.filter((g) => !g.ended);
  return [
    {
      key: 'connect',
      label: 'Connect Instagram or Facebook',
      done: connected && expired.length === 0,
      fix: expired.length ? 'Reconnect ' + expired.map((x) => x.platform).join(' and ') : undefined,
      href: '/creator/accounts',
    },
    { key: 'join', label: 'Join a campaign', done: live.length > 0, href: '/creator/campaigns' },
    { key: 'links', label: 'Get your links', done: live.some((g) => g.links.length > 0), href: '/creator/links' },
  ];
}

/** A campaign's reusable invite links, newest first. Returns stand-in data. */
export async function listInviteLinks(_campaignId: string): Promise<InviteLink[]> {
  return [
    {
      id: 'wg-7kq2',
      url: '/invite?link=wg-7kq2',
      used: 4,
      cap: 25,
      expiresOn: 'Dec 20',
      template: 'Standard: 12%, 10%, 8%',
      rates: { manychat: 12, 'link-in-bio': 10, 'facebook-bio-button': 8, 'manychat-growth': 12 },
    },
    {
      id: 'wg-r5mx',
      url: '/invite?link=wg-r5mx',
      used: 2,
      cap: 5,
      expiresOn: 'Dec 12',
      template: 'With retainer: 12%, 10%, 8%, $250 a month',
      rates: { manychat: 12, 'link-in-bio': 10, 'facebook-bio-button': 8, 'manychat-growth': 12 },
      retainer: 250,
    },
  ];
}

/** Creator > Accounts: the logins, the accounts AIC reads through them (followers, the last 30 days of views and
    videos), and their activity from the audit trail. The signed-in creator's own only. */
export async function getCreatorAccounts(creatorId: string): Promise<CreatorAccounts> {
  const c = await signedInCreator(creatorId);
  const [{ logins, accounts }, ways] = await Promise.all([socialOf(c.id), metaWays()]);
  const ids = logins.map((l) => l.id);
  const events = ids.length
    ? ((await db().execute(sql`
        select a.action, a.entity_id, a.after, a.at as created_at from audit_log a
        where a.entity_type = 'meta_login' and a.entity_id in (${sql.join(
          ids.map((i) => sql`${i}`),
          sql`, `,
        )})
        order by a.at desc limit 50`)) as unknown as {
        action: string;
        entity_id: string;
        after: { kind?: string; pages?: number } | null;
        created_at: Date;
      }[])
    : [];
  const namesOf = (loginId: string) =>
    accounts
      .filter((a) => a.login_id === loginId)
      .map((a) => a.name)
      .join(' and ') || 'Its accounts';
  const activity: AccountEvent[] = [];
  for (const e of events) {
    const l = logins.find((x) => x.id === e.entity_id);
    if (!l) continue;
    const p = PLATFORM[l.kind];
    const date = longDate(new Date(e.created_at));
    // the Pages come from the accounts as they are now: the audit trail holds counts, never names read from Meta
    const added = e.after?.pages
      ? accounts.filter((a) => a.login_id === l.id && a.platform === 'facebook').map((a) => a.name)
      : [];
    if (e.action === 'meta.connect')
      activity.push({
        date,
        tone: 'good',
        text:
          p +
          ' connected as ' +
          l.name +
          '.' +
          (added.length ? ' Added the Page' + (added.length > 1 ? 's ' : ' ') + added.join(' and ') + '.' : ''),
      });
    else if (e.action === 'meta.reconnect')
      activity.push({ date, tone: 'good', text: p + ' reconnected as ' + l.name + '.' });
    else if (e.action === 'meta.expired')
      activity.push({
        date,
        tone: 'warn',
        text: 'Your ' + p + ' login expired. ' + namesOf(l.id) + ' stopped updating.',
      });
    else if (e.action === 'meta.deauthorized')
      activity.push({
        date,
        tone: 'warn',
        text: 'AIC was removed in your ' + p + ' settings. ' + namesOf(l.id) + ' stopped updating.',
      });
  }
  return {
    logins: logins.map((l) => ({
      id: l.id,
      platform: PLATFORM[l.kind],
      name: l.name,
      status: l.status === 'connected' ? 'connected' : 'expired',
      since: shortDate(l.connected_at),
      read:
        l.status === 'connected'
          ? l.last_read_at
            ? ago(l.last_read_at).replace(/^Just now$/, 'just now')
            : 'in a few minutes'
          : shortDate(l.expired_at ?? l.connected_at),
    })),
    accounts: accounts.map((a) => ({
      id: a.id,
      platform: PLATFORM[a.platform],
      name: a.name,
      kind: a.platform === 'instagram' ? 'Instagram account' : 'Facebook Page',
      loginId: a.login_id,
      followers: Number(a.followers),
      views30: Number(a.views30),
      videos30: Number(a.videos30),
      live: logins.find((l) => l.id === a.login_id)?.status === 'connected',
    })),
    activity,
    ways,
  };
}

/** the sign-ins offered on Accounts: none until AIC's Meta app is set up (or the mock on this machine and staging) */
async function metaWays(): Promise<('Instagram' | 'Facebook')[]> {
  const { waysIn } = await import('@/lib/server/meta/provider');
  return waysIn().map((k) => PLATFORM[k]);
}
