/* AIC Creator Platform: the finance export and reconciliation, for admins only.

   - financeExport(): one month's approved, locked and paid statements as CSV for the finance team: creator, email,
     brand, month, commission, retainer, adjustments, total, status, paid on, method, reference, and how and where the
     creator asked to be paid. Amounts are plain numbers ("1206.80"); text is
     quoted and formula-safe, the same rules as the screens' own CSV exports (lib/client/files.ts).
   - reconciliation(): per month, what is locked against what is paid, with the locked statements not yet paid.
   - payoutBatches(): the recorded payouts, each with the statements on it and whether their totals agree.
   - lockedDrift(): locked and paid statements whose live figures now differ (Amazon restated sales after the
     lock), for an admin report. They stay as locked; a correction is an adjustment on a later statement. */
import 'server-only';
import { sql } from 'drizzle-orm';
import { audit } from '../audit';
import { db } from '../db';
import { ActionError, type Viewer } from '../viewer';
import { getMoneySettings, type MoneySettings } from './config';
import { monthLabel, monthWindow, parseMonth, todayIn } from './dates';
import { decimalCents, toCents } from './maths';
import { workOutFigures } from './statements';
import { PAYOUT_METHOD_LABEL, type PayoutMethod } from './workflow';

function assertAdmin(v: Viewer): void {
  if (v.role !== 'admin') throw new ActionError("You don't have access to that.", 'forbidden');
}

/* ---- CSV ---- */

/** a cell: text, cents (written as a plain decimal number) or empty */
export type Cell = { text: string } | { cents: number } | null;

/** Text a spreadsheet would read as a formula (=, +, -, @ first, also after leading spaces, or a tab or carriage
    return first) gets a leading apostrophe; then it is quoted with quotes doubled. */
export function csvText(v: string): string {
  const safe = /^[\t\r]/.test(v) || /^\s*[=+\-@]/.test(v) ? "'" + v : v;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function csvCell(c: Cell): string {
  if (c === null) return '';
  return 'cents' in c ? decimalCents(c.cents) : csvText(c.text);
}

/** the header and rows as CSV, CRLF between lines */
export function toCsv(head: string[], rows: Cell[][]): string {
  return [head.map(csvText).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') + '\r\n';
}

export const STATUS_LABEL: Record<string, string> = {
  open: 'Settling',
  final: 'Final',
  approved: 'Approved',
  locked: 'Locked',
  paid: 'Paid',
};

export const FINANCE_HEAD = [
  'Creator',
  'Email',
  'Brand',
  'Month',
  'Commission',
  'Retainer',
  'Adjustments',
  'Total',
  'Status',
  'Paid on',
  'Method',
  'Reference',
  'Pay by',
  'Pay to',
];

/** A month's statements as the finance team's CSV. The export is written to the audit log (it holds emails). */
export async function financeExport(
  viewer: Viewer,
  month: string,
  ctx: { ip?: string | null } = {},
): Promise<{ filename: string; csv: string; rows: number }> {
  assertAdmin(viewer);
  let m: ReturnType<typeof parseMonth>;
  try {
    m = parseMonth(month);
  } catch {
    throw new ActionError('Choose a month.');
  }
  const rows = (await db().execute(sql`
    select c.name as creator, c.email, b.name as brand, to_char(s.month, 'YYYY-MM') as month,
      s.commission_cents::text as commission, s.retainer_cents::text as retainer,
      s.adjustments_cents::text as adjustments, s.total_cents::text as total, s.status,
      s.paid_on::text as paid_on, s.payout_method, s.payout_ref, c.payout_method as pay_by, c.payout_email as pay_to
    from statements s
    join creators c on c.id = s.creator_id
    join brands b on b.id = s.brand_id
    where s.month = ${m.first}::date and s.status in ('approved', 'locked', 'paid')
    order by b.name, c.name, s.id
  `)) as unknown as Record<string, string | null>[];
  const t = (v: string | null): Cell => (v === null || v === '' ? null : { text: v });
  const csv = toCsv(
    FINANCE_HEAD,
    rows.map((r) => [
      t(r.creator),
      t(r.email),
      t(r.brand),
      t(r.month),
      { cents: toCents(r.commission) },
      { cents: toCents(r.retainer) },
      { cents: toCents(r.adjustments) },
      { cents: toCents(r.total) },
      t(STATUS_LABEL[r.status!] ?? r.status),
      t(r.paid_on),
      t(r.payout_method ? PAYOUT_METHOD_LABEL[r.payout_method as PayoutMethod] : null),
      t(r.payout_ref),
      // what the creator asked for on their profile: empty until they say
      t(r.pay_by ? PAYOUT_METHOD_LABEL[r.pay_by as PayoutMethod] : null),
      t(r.pay_to),
    ]),
  );
  await db().transaction((tx) =>
    audit(
      tx,
      viewer,
      { action: 'statements.export', entityType: 'statement', after: { month: m.key, rows: rows.length } },
      ctx.ip,
    ),
  );
  return { filename: `aic-statements-for-finance-${m.key}.csv`, csv, rows: rows.length };
}

/* ---- reconciliation ---- */

export interface UnpaidStatement {
  id: string;
  creatorId: string;
  creator: string;
  brand: string;
  totalCents: number;
  /** YYYY-MM-DD */
  lockedOn: string | null;
}

export interface ReconMonth {
  /** "2026-10" */
  month: string;
  /** "October 2026" */
  label: string;
  statements: number;
  /** locked or paid */
  lockedCount: number;
  lockedCents: number;
  paidCount: number;
  paidCents: number;
  /** locked and not yet paid: lockedCents - paidCents */
  unpaidCount: number;
  unpaidCents: number;
  /** the payout batches recorded for the month, added up; equals paidCents when the books agree */
  batchCents: number;
  balanced: boolean;
  /** the locked, unpaid statements behind unpaidCents (only with { withUnpaid: true } or for one month) */
  unpaid?: UnpaidStatement[];
}

/** Reconciliation by month, newest first: locked against paid, and (optionally) the unpaid statements. */
export async function reconciliation(
  viewer: Viewer,
  opts: { months?: number; month?: string; withUnpaid?: boolean } = {},
): Promise<ReconMonth[]> {
  assertAdmin(viewer);
  const only = opts.month ? parseMonth(opts.month).first : null;
  const limit = Math.min(Math.max(opts.months ?? 24, 1), 120);
  const rows = (await db().execute(sql`
    with s as (
      select month,
        count(*) as statements,
        count(*) filter (where status in ('locked', 'paid')) as locked_count,
        coalesce(sum(total_cents) filter (where status in ('locked', 'paid')), 0)::text as locked_cents,
        count(*) filter (where status = 'paid') as paid_count,
        coalesce(sum(total_cents) filter (where status = 'paid'), 0)::text as paid_cents,
        count(*) filter (where status = 'locked') as unpaid_count,
        coalesce(sum(total_cents) filter (where status = 'locked'), 0)::text as unpaid_cents
      from statements
      ${only ? sql`where month = ${only}::date` : sql``}
      group by month
    ),
    b as (
      select month, coalesce(sum(total_cents), 0)::text as batch_cents from payout_batches
      ${only ? sql`where month = ${only}::date` : sql``}
      group by month
    )
    select to_char(s.month, 'YYYY-MM') as month, s.statements::int, s.locked_count::int, s.locked_cents,
      s.paid_count::int, s.paid_cents, s.unpaid_count::int, s.unpaid_cents, coalesce(b.batch_cents, '0') as batch_cents
    from s left join b on b.month = s.month
    order by s.month desc
    limit ${limit}
  `)) as unknown as Record<string, string | number>[];

  const out: ReconMonth[] = rows.map((r) => {
    const paidCents = toCents(r.paid_cents);
    const batchCents = toCents(r.batch_cents);
    return {
      month: String(r.month),
      label: monthLabel(String(r.month)),
      statements: Number(r.statements),
      lockedCount: Number(r.locked_count),
      lockedCents: toCents(r.locked_cents),
      paidCount: Number(r.paid_count),
      paidCents,
      unpaidCount: Number(r.unpaid_count),
      unpaidCents: toCents(r.unpaid_cents),
      batchCents,
      balanced: batchCents === paidCents,
    };
  });

  if ((opts.withUnpaid || only) && out.length) {
    const unpaid = (await db().execute(sql`
      select s.id, s.creator_id, to_char(s.month, 'YYYY-MM') as month, c.name as creator, b.name as brand,
        s.total_cents::text as total, to_char(s.locked_at at time zone 'UTC', 'YYYY-MM-DD') as locked_on
      from statements s
      join creators c on c.id = s.creator_id
      join brands b on b.id = s.brand_id
      where s.status = 'locked'
        ${only ? sql`and s.month = ${only}::date` : sql`and s.month >= ${out[out.length - 1].month + '-01'}::date`}
      order by s.month desc, s.total_cents desc, c.name
    `)) as unknown as Record<string, string | null>[];
    for (const m of out) m.unpaid = [];
    const byMonth = new Map(out.map((m) => [m.month, m]));
    for (const u of unpaid) {
      byMonth.get(u.month!)?.unpaid!.push({
        id: u.id!,
        creatorId: u.creator_id!,
        creator: u.creator!,
        brand: u.brand!,
        totalCents: toCents(u.total),
        lockedOn: u.locked_on,
      });
    }
  }
  return out;
}

export interface PayoutBatchView {
  id: string;
  month: string;
  method: PayoutMethod;
  methodLabel: string;
  reference: string;
  paidOn: string;
  totalCents: number;
  statements: number;
  /** the paid statements on the batch, added up; equals totalCents when the batch is whole */
  statementsCents: number;
  balanced: boolean;
}

/** Payout batches, newest first. */
export async function payoutBatches(
  viewer: Viewer,
  opts: { limit?: number; month?: string } = {},
): Promise<PayoutBatchView[]> {
  assertAdmin(viewer);
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 1000);
  const only = opts.month ? parseMonth(opts.month).first : null;
  const rows = (await db().execute(sql`
    select pb.id, to_char(pb.month, 'YYYY-MM') as month, pb.method, pb.reference, pb.paid_on::text as paid_on,
      pb.total_cents::text as total, count(s.id)::int as statements,
      coalesce(sum(s.total_cents), 0)::text as statements_total
    from payout_batches pb
    left join statements s on s.payout_batch_id = pb.id
    ${only ? sql`where pb.month = ${only}::date` : sql``}
    group by pb.id
    order by pb.paid_on desc, pb.created_at desc
    limit ${limit}
  `)) as unknown as Record<string, string | number>[];
  return rows.map((r) => {
    const totalCents = toCents(r.total);
    const statementsCents = toCents(r.statements_total);
    const method = String(r.method) as PayoutMethod;
    return {
      id: String(r.id),
      month: String(r.month),
      method,
      methodLabel: PAYOUT_METHOD_LABEL[method],
      reference: String(r.reference),
      paidOn: String(r.paid_on),
      totalCents,
      statements: Number(r.statements),
      statementsCents,
      balanced: totalCents === statementsCents,
    };
  });
}

/* ---- drift after lock ---- */

export interface LockedDrift {
  id: string;
  creatorId: string;
  creator: string;
  brand: string;
  status: 'locked' | 'paid';
  lockedSalesBaseCents: number;
  liveSalesBaseCents: number;
  lockedCommissionCents: number;
  liveCommissionCents: number;
  lockedRetainerCents: number;
  liveRetainerCents: number;
  /** live commission + retainer minus locked: what a correcting adjustment would be */
  differenceCents: number;
}

/** A month's locked and paid statements whose figures, worked out again now, differ from what was locked. */
export async function lockedDrift(
  viewer: Viewer,
  month: string,
  ctx: { today?: string; settings?: MoneySettings } = {},
): Promise<LockedDrift[]> {
  assertAdmin(viewer);
  const settings = ctx.settings ?? (await getMoneySettings());
  const win = monthWindow(parseMonth(month).key, ctx.today ?? todayIn(settings.timezone), settings.lockAfterDays);
  const rows = (await db().execute(sql`
    select s.id, s.creator_id, s.brand_id, s.status, c.name as creator, b.name as brand,
      s.sales_base_cents::text as base, s.commission_cents::text as commission, s.retainer_cents::text as retainer
    from statements s
    join creators c on c.id = s.creator_id
    join brands b on b.id = s.brand_id
    where s.month = ${win.month.first}::date and s.status in ('locked', 'paid')
    order by b.name, c.name
  `)) as unknown as Record<string, string>[];
  if (!rows.length) return [];
  const pairs = rows.map((r) => ({ creatorId: r.creator_id, brandId: r.brand_id }));
  const live = await workOutFigures(db(), win, settings, { pairs }, pairs);
  const out: LockedDrift[] = [];
  for (const r of rows) {
    const f = live.get(r.creator_id + '|' + r.brand_id)!;
    const locked = { base: toCents(r.base), commission: toCents(r.commission), retainer: toCents(r.retainer) };
    if (
      f.salesBaseCents === locked.base &&
      f.commissionCents === locked.commission &&
      f.retainerCents === locked.retainer
    ) {
      continue;
    }
    out.push({
      id: r.id,
      creatorId: r.creator_id,
      creator: r.creator,
      brand: r.brand,
      status: r.status as 'locked' | 'paid',
      lockedSalesBaseCents: locked.base,
      liveSalesBaseCents: f.salesBaseCents,
      lockedCommissionCents: locked.commission,
      liveCommissionCents: f.commissionCents,
      lockedRetainerCents: locked.retainer,
      liveRetainerCents: f.retainerCents,
      differenceCents: f.commissionCents + f.retainerCents - locked.commission - locked.retainer,
    });
  }
  return out;
}
