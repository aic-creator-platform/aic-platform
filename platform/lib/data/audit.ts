/* AIC Creator Platform: the audit trail. Who changed what and when, with the value before and after, read
   from audit_log (written in the same transaction as each change). The rows are turned into the display shape the
   audit log and a brand's Activity tab show: actor, action label, target, brand, before and after as short text. */
import 'server-only';
import { sql } from 'drizzle-orm';
import { db } from '@/lib/server/db';
import { cents, longDate, PLACEMENT_NAME } from '@/lib/server/display';
import { getSetting } from '@/lib/server/settings';
import { findBrand } from '@/lib/server/team';
import { activeBrandId, canSeeBrand, requireActor } from '@/lib/server/viewer';
import { MONTHS_LONG } from '@/lib/format';
import type { AuditActorRole, AuditEvent, AuditTargetType } from '@/lib/audit-targets';
import type { PlacementKind } from '@/lib/types';

export type { AuditActorRole, AuditEvent, AuditTargetType } from '@/lib/audit-targets';

/** how many of the newest events a screen gets (the filters work on these in the browser) */
const MAX_EVENTS = 2000;

type Json = Record<string, unknown> | null;

interface AuditRow {
  id: string | number;
  at: Date | string;
  actor_role: 'admin' | 'brand' | 'creator' | null;
  actor_name: string | null;
  actor_email: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  brand: string | null;
  marketplace: string | null;
  target_name: string | null;
  before: Json;
  after: Json;
}

const ROLE: Record<string, AuditActorRole> = { admin: 'AIC admin', brand: 'Brand', creator: 'Creator' };

const TARGET: Record<string, AuditTargetType> = {
  commission_rule: 'Commission rule',
  statement: 'Statement',
  adjustment: 'Statement',
  payout_batch: 'Payout',
  invite: 'Invite',
  invite_link: 'Invite',
  tracking_link: 'Tracking link',
  social_account: 'Social account',
  meta_connection: 'Social account',
  meta_login: 'Social account',
  amazon_connection: 'Amazon Ads',
  amazon: 'Amazon Ads',
  api_key: 'API key',
  report: 'Report email',
  report_recipient: 'Report email',
  application: 'Application',
  access_request: 'Access request',
  campaign: 'Campaign',
  creator: 'Creator',
  brand: 'Brand',
  user: 'User',
  setting: 'Setting',
  platform_setting: 'Setting',
};

/** each recorded action as people read it; the key picks the pill's tone in AuditTable */
const ACTION: Record<string, [key: string, label: string]> = {
  'commission_rule.save': ['rate.changed', 'Rate changed'],
  'statement.approve': ['statement.approved', 'Approved'],
  'statement.unapprove': ['statement.unapprove', 'Sent back to review'],
  'statement.lock': ['statement.locked', 'Locked'],
  'statement.pay': ['statement.paid', 'Paid'],
  'statement.recompute': ['statement.recompute', 'Worked out again'],
  'statements.recompute': ['statements.recompute', 'Month worked out again'],
  'statements.export': ['statements.export', 'Exported for finance'],
  'adjustment.add': ['statement.adjusted', 'Adjustment added'],
  'payout_batch.create': ['payout.sent', 'Payout recorded'],
  'payout_batch.add': ['payout.sent', 'Added to payout'],
  'user.invite': ['invite.sent', 'Invite sent'],
  'invite.withdraw': ['invite.withdraw', 'Invite withdrawn'],
  'brand_member.add': ['brand_member.add', 'Added to the team'],
  'campaign.invite_creators': ['invite.sent', 'Creators invited'],
  'campaign.join': ['invite.accepted', 'Joined campaign'],
  'campaign.join_link': ['invite.accepted', 'Joined by invite link'],
  'invite_link.create': ['invite_link.create', 'Invite link created'],
  'invite_link.revoke': ['invite_link.revoke', 'Invite link revoked'],
  'tracking_link.create': ['link.created', 'Links created'],
  'tracking_link.import': ['link.created', 'Links imported'],
  'amazon.connect_start': ['amazon.connect_start', 'Connect started'],
  'amazon.connect': ['amazon.connected', 'Connected'],
  'amazon.profile': ['amazon.profile', 'Profile chosen'],
  'amazon.advertiser': ['amazon.advertiser', 'Advertiser set'],
  'amazon.disconnect': ['amazon.disconnect', 'Disconnected'],
  'amazon.sync_retry': ['amazon.sync_retry', 'Sync retried'],
  'amazon.expired': ['amazon.sync_failed', 'Connection expired'],
  'amazon.csv_import': ['amazon.csv_import', 'CSV imported'],
  'meta.connect_start': ['meta.connect_start', 'Instagram or Facebook connect started'],
  'meta.connect_result': ['meta.connect_result', 'Instagram or Facebook connect finished'],
  'meta.disconnect': ['meta.disconnect', 'Instagram or Facebook disconnected'],
  'api_key.create': ['apikey.created', 'Key created'],
  'api_key.revoke': ['api_key.revoke', 'Key revoked'],
  'application.create': ['application.create', 'Applied'],
  'application.review': ['application.review', 'Under review'],
  'application.approve': ['invite.accepted', 'Approved'],
  'application.invite_link': ['invite.sent', 'Invite link made'],
  'application.decline': ['application.decline', 'Declined'],
  'access_request.create': ['access_request.create', 'Access requested'],
  'brand.create': ['brand.create', 'Brand added'],
  'campaign.create': ['campaign.create', 'Campaign created'],
  'creator.placements.update': ['creator.placements.update', 'Placements changed'],
  'creator.profile.update': ['creator.profile.update', 'Profile updated'],
  'creator.reconnect_reminder': ['creator.reconnect_reminder', 'Reconnect reminder sent'],
  'setting.update': ['setting.update', 'Settings changed'],
  'report_schedule.set': ['report_schedule.set', 'Report emails changed'],
};

const SETTING_NAME: Record<string, string> = {
  discord: 'Discord alerts',
  'white-label': 'White-label',
  subscriptions: 'Subscription hook',
  'sync-alerts': 'Sync alerts',
  money: 'Money settings',
  amazon: 'Amazon settings',
};

const STATUS: Record<string, string> = {
  // a Meta connect's outcome (meta.connect_result), in the words the creator was shown
  connected: 'Connected',
  'no-accounts': 'No accounts to read',
  'no-instagram': 'No Instagram account on the Page',
  'missing-permissions': 'Permissions not granted',
  'account-taken': 'Account already taken',
  unavailable: 'Connecting not open',
  denied: 'Cancelled by the creator',
  expired: 'Took too long',
  open: 'Settling',
  final: 'Final',
  approved: 'Approved',
  locked: 'Locked',
  paid: 'Paid',
  'under-review': 'Under review',
};

const RATE_KEY: Record<string, string> = {
  manychat: 'ManyChat',
  growth: 'ManyChat growth',
  linkInBio: 'Link-in-bio',
  fbBio: 'Facebook bio button',
};

const capital = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** "payoutEmail" to "Payout email", "connect_start" to "Connect start" */
function words(key: string): string {
  return capital(
    key
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .toLowerCase(),
  );
}

/** "2026-11" to "November 2026" */
function monthText(v: unknown): string | null {
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2})/.exec(v) : null;
  return m ? MONTHS_LONG[Number(m[2]) - 1] + ' ' + m[1] : null;
}

const pct = (bps: number) => Math.round(bps) / 100 + '%';

/** one recorded value as short text, or '' to leave it out */
function valueText(key: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' && /cents$/i.test(key)) return cents(v);
  if (typeof v === 'number' && /bps$/i.test(key)) return pct(v);
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  if (key === 'status' && typeof v === 'string') return STATUS[v] ?? words(v);
  if (key === 'month') return monthText(v) ?? String(v);
  if (key === 'method' && typeof v === 'string')
    return v === 'bank' ? 'Bank transfer' : v === 'paypal' ? 'PayPal' : capital(v);
  if (Array.isArray(v)) {
    return v
      .filter((x) => typeof x === 'string' || typeof x === 'number')
      .map((x) => (typeof x === 'string' && x in PLACEMENT_NAME ? PLACEMENT_NAME[x as PlacementKind] : String(x)))
      .join(', ');
  }
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Object.keys(o).some((k) => k in RATE_KEY)) return rateText(o);
    return '';
  }
  if (typeof v === 'string' && v in PLACEMENT_NAME) return PLACEMENT_NAME[v as PlacementKind];
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(v)) return longDate(v);
  return String(v);
}

/** rates in basis points ({ manychat: 1200, ... }) as "ManyChat 12%, Link-in-bio 10%" */
function rateText(o: Record<string, unknown>): string {
  return Object.entries(RATE_KEY)
    .filter(([k]) => typeof o[k] === 'number')
    .map(([k, name]) => name + ' ' + pct(o[k] as number))
    .join(', ');
}

const SKIP = new Set(['changes', 'subject', 'note', 'webhook', 'returnTo', 'cause', 'rows']);

/** a before or after object as one short line: "Status: Approved, Total: $1,206.80" */
function showValue(v: Json): string | null {
  if (!v || typeof v !== 'object') return null;
  const rates = rateText(v);
  const parts: string[] = rates ? [rates] : [];
  for (const [k, x] of Object.entries(v)) {
    if (/id$/i.test(k) || SKIP.has(k) || k in RATE_KEY) continue;
    const s = valueText(k, x);
    if (!s) continue;
    parts.push(k === 'status' ? s : words(k.replace(/(.)(Cents|Bps)$/, '$1')) + ': ' + s);
  }
  const out = parts.join(', ');
  if (!out) return null;
  return out.length > 160 ? out.slice(0, 159) + '…' : out;
}

/** a commission rule change: the fields it changed, before and after */
function ruleChange(after: Json): { before: string | null; after: string | null } | null {
  const changes = after?.changes;
  if (!Array.isArray(changes) || !changes.length) return null;
  const list = changes as { field?: string; from?: string; to?: string }[];
  return {
    before: list.map((c) => (c.field ?? '') + ' ' + (c.from ?? '')).join(', '),
    after: list.map((c) => (c.field ?? '') + ' ' + (c.to ?? '')).join(', '),
  };
}

function targetLabel(r: AuditRow): string {
  const a = r.after ?? {};
  const b = r.before ?? {};
  const pick = (k: string) =>
    typeof a[k] === 'string' ? (a[k] as string) : typeof b[k] === 'string' ? (b[k] as string) : null;
  const market = r.marketplace ? capital(r.marketplace) : '';
  switch (r.entity_type) {
    case 'commission_rule':
      return pick('subject') ?? r.target_name ?? 'Default rates';
    case 'statement':
      if (r.target_name) return r.target_name;
      return 'Statements' + (monthText(a.month) ? ', ' + monthText(a.month) : '');
    case 'payout_batch':
      return pick('reference') ?? r.target_name ?? 'Payout';
    case 'amazon_connection':
    case 'amazon':
      return r.brand ? r.brand + (market ? ', ' + market : '') : 'Amazon Ads';
    case 'api_key':
      return (r.brand ? r.brand + ', ' : '') + (r.target_name ?? pick('name') ?? 'API key');
    case 'setting':
    case 'platform_setting':
      return SETTING_NAME[r.entity_id ?? ''] ?? words(r.entity_id ?? 'settings');
    case 'invite':
      return pick('email') ?? r.target_name ?? 'Invite';
    case 'user':
      return r.target_name ?? pick('email') ?? 'User';
    default:
      return r.target_name ?? pick('name') ?? words(r.entity_type);
  }
}

/** a moment as ISO 8601 in a timezone, with its offset ("2026-12-03T16:12:00-05:00") */
function isoIn(d: Date, timeZone: string): string {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'longOffset',
    }).formatToParts(d);
  } catch {
    return d.toISOString();
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const zone = get('timeZoneName').replace('GMT', '') || '+00:00';
  return (
    get('year') +
    '-' +
    get('month') +
    '-' +
    get('day') +
    'T' +
    get('hour') +
    ':' +
    get('minute') +
    ':' +
    get('second') +
    zone
  );
}

function toEvent(r: AuditRow, timeZone: string): AuditEvent {
  const [key, label] = ACTION[r.action] ?? [
    r.action,
    r.action.endsWith('.onboard.account')
      ? 'Account set up'
      : r.action.startsWith('settings.')
        ? 'Settings changed'
        : words(r.action.slice(r.action.lastIndexOf('.') + 1)),
  ];
  const rule = r.entity_type === 'commission_rule' ? ruleChange(r.after) : null;
  const onlyRetainer =
    rule && Array.isArray(r.after?.changes)
      ? (r.after!.changes as { field?: string }[]).every((c) => c.field === 'Monthly retainer')
      : false;
  const note = typeof r.after?.note === 'string' ? (r.after.note as string) : undefined;
  return {
    id: String(r.id),
    at: isoIn(new Date(r.at), timeZone),
    actor: r.actor_role
      ? { name: r.actor_name ?? 'Someone', email: r.actor_email, role: ROLE[r.actor_role] ?? 'System' }
      : { name: 'AIC', email: null, role: 'System' },
    action: onlyRetainer ? { key: 'retainer.changed', label: 'Retainer changed' } : { key, label },
    target: { type: TARGET[r.entity_type] ?? 'Setting', label: targetLabel(r) },
    brand: r.brand,
    before: rule ? rule.before : showValue(r.before),
    after: rule ? rule.after : showValue(r.after),
    ...(note ? { note } : {}),
  };
}

const UUID = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

/** the newest events, all brands or one, with the actor, brand and the name of what changed */
async function readEvents(brandId: string | null): Promise<AuditEvent[]> {
  const [rows, money] = await Promise.all([
    db().execute(sql`
      with a as (
        select a.*, case when a.entity_id ~* ${UUID} then a.entity_id::uuid end as uid
        from audit_log a
        ${brandId ? sql`where a.brand_id = ${brandId}::uuid` : sql``}
        order by a.at desc, a.id desc
        limit ${MAX_EVENTS}
      )
      select a.id, a.at, a.actor_role, a.action, a.entity_type, a.entity_id, a.before, a.after,
        u.name as actor_name, u.email as actor_email, b.name as brand, b.marketplace,
        case a.entity_type
          when 'statement' then (select c.name || ', ' || to_char(s.month, 'FMMonth YYYY') from statements s
            join creators c on c.id = s.creator_id where s.id = a.uid)
          when 'creator' then (select name from creators where id = a.uid)
          when 'campaign' then (select name from campaigns where id = a.uid)
          when 'application' then (select full_name from applications where id = a.uid)
          when 'user' then (select name from users where id = a.uid)
          when 'brand' then (select name from brands where id = a.uid)
          when 'api_key' then (select name from api_keys where id = a.uid)
          when 'invite' then (select coalesce(name, email) from invites where id = a.uid)
          when 'invite_link' then (select ca.name from invite_links il join campaigns ca on ca.id = il.campaign_id
            where il.id = a.uid)
          when 'tracking_link' then (select cr.name || ', ' || ca.name from tracking_links l
            join creators cr on cr.id = l.creator_id join campaigns ca on ca.id = l.campaign_id where l.id = a.uid)
          when 'payout_batch' then (select reference from payout_batches where id = a.uid)
          when 'access_request' then (select coalesce(company_name, name) from access_requests where id = a.uid)
        end as target_name
      from a
      left join users u on u.id = a.actor_user_id
      left join brands b on b.id = a.brand_id
      order by a.at desc, a.id desc`),
    getSetting('money'),
  ]);
  return (rows as unknown as AuditRow[]).map((r) => toEvent(r, money.timezone));
}

/** Every change across AIC, newest first (the latest 2,000). Admins only. */
export async function listAuditEvents(): Promise<AuditEvent[]> {
  await requireActor('admin');
  return readEvents(null);
}

/** One brand's changes (its links, rates, statements, reports and connections), newest first. Admins, or the brand's
    own team. The brand is the one passed (an id or slug) when the viewer may see it; a brand user otherwise gets the
    brand they are viewing. */
export async function listBrandActivity(brandId: string): Promise<AuditEvent[]> {
  const v = await requireActor('admin', 'brand');
  const found = brandId ? await findBrand(brandId) : null;
  const id = found && canSeeBrand(v, found.id) ? found.id : v.role === 'brand' ? await activeBrandId(v) : null;
  if (!id) return [];
  const events = await readEvents(id);
  // a brand sees who did what by name; only its own team's email addresses
  return v.role === 'admin'
    ? events
    : events.map((e) => (e.actor.role === ROLE.brand ? e : { ...e, actor: { ...e.actor, email: null } }));
}
