/* AIC Creator Platform: what admins do to statements. A statement moves
     open -> final (by the calendar) -> approved -> locked -> paid
   and goes back to review (final) when an admin unapproves it or adds an adjustment to it. Every function here:
   - takes the acting viewer and refuses anyone but an admin;
   - checks every statement first and changes all of them or none (bulk actions say how many changed; one already
     in the state asked for is left alone and counted as unchanged);
   - locks the rows it reads (month, creator, brand order, as the statement run writes them), changes them in one
     transaction, and writes the audit rows in that transaction with one insert;
   - tells creators when a statement is locked or paid: the bell in the same transaction, the emails from a
     'statements.notify' job afterwards (lib/server/money/notices.ts).
   The database refuses the same wrong moves on its own (db/migrations 0001, 0003, 0007, 0010); this is the
   friendly layer.

   Negative months: a statement whose total is below zero locks at $0. A "Carried forward" adjustment
   brings it to zero and the same balance goes onto the creator and brand's next open or final statement (created
   when there is none). Nothing negative is ever paid.

   Payouts are recorded, never sent: markPaid notes the date, method and reference of money AIC already sent. A $0
   statement is marked paid with no batch (settled, nothing sent). */
import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { adjustments, payoutBatches } from '@/db/schema';
import { isUniqueViolation } from '../action';
import type { AuditEntry } from '../audit';
import { db } from '../db';
import { ActionError, type Viewer } from '../viewer';
import { emitEvent } from '../webhooks';
import { auditMany } from './bulk';
import { getMoneySettings, type MoneySettings } from './config';
import {
  addDays,
  ATTRIBUTION_DAYS,
  dayLabel,
  isRealDate,
  monthLabel,
  monthOf,
  monthWindow,
  parseMonth,
  shiftMonth,
  todayIn,
} from './dates';
import { formatCents, toCents } from './maths';
import { PAYOUT_LABEL, queueStatementNotices } from './notices';
import { computeMonth, pairKey, workOutFigures } from './statements';
import { isUuid, uuidArray } from './sqlx';

/** the most statements one bulk action takes */
export const MAX_BULK = 5_000;

export type PayoutMethod = 'paypal' | 'bank' | 'wise';
export const PAYOUT_METHOD_LABEL = PAYOUT_LABEL as Record<PayoutMethod, string>;

type Status = 'open' | 'final' | 'approved' | 'locked' | 'paid';

interface Row {
  id: string;
  creatorId: string;
  brandId: string;
  /** "2026-11" */
  month: string;
  status: Status;
  salesBaseCents: number;
  commissionCents: number;
  retainerCents: number;
  adjustmentsCents: number;
  totalCents: number;
  paidOn: string | null;
  payoutMethod: PayoutMethod | null;
  payoutRef: string | null;
  creatorName: string;
  creatorEmail: string;
  creatorUserId: string | null;
  brandName: string;
}

interface Ctx {
  /** the visitor's IP for the audit rows (clientIp()) */
  ip?: string | null;
  /** "today" in the money timezone; tests pin it */
  today?: string;
  settings?: MoneySettings;
}

function assertAdmin(v: Viewer): void {
  if (v.role !== 'admin') throw new ActionError("You don't have access to that.", 'forbidden');
}

async function calendar(ctx: Ctx): Promise<{ settings: MoneySettings; today: string }> {
  const settings = ctx.settings ?? (await getMoneySettings());
  return { settings, today: ctx.today ?? todayIn(settings.timezone) };
}

/** ids as lower-case, unique uuids, refusing an empty or oversized list */
function cleanIds(ids: readonly string[]): string[] {
  const out = [...new Set(ids.map((id) => String(id).trim().toLowerCase()))];
  if (!out.length) throw new ActionError('Choose at least one statement.');
  if (out.length > MAX_BULK)
    throw new ActionError(`Choose ${MAX_BULK.toLocaleString('en-US')} or fewer statements at a time.`);
  if (!out.every(isUuid)) throw new ActionError('That statement no longer exists.', 'not-found');
  return out;
}

const plural = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many);

/** reads and locks the statements (with their creator and brand), refusing when any is missing */
async function lockRows(tx: Tx, ids: string[]): Promise<Row[]> {
  const rows = (await tx.execute(sql`
    select s.id, s.creator_id, s.brand_id, to_char(s.month, 'YYYY-MM') as month, s.status,
      s.sales_base_cents::text as sales_base_cents, s.commission_cents::text as commission_cents,
      s.retainer_cents::text as retainer_cents, s.adjustments_cents::text as adjustments_cents,
      s.total_cents::text as total_cents, s.paid_on::text as paid_on, s.payout_method, s.payout_ref,
      c.name as creator_name, c.email as creator_email, c.user_id as creator_user_id, b.name as brand_name
    from statements s
    join creators c on c.id = s.creator_id
    join brands b on b.id = s.brand_id
    where s.id = any(${uuidArray(ids)})
    order by s.month, s.creator_id, s.brand_id
    for update of s
  `)) as unknown as Record<string, string | null>[];
  if (rows.length !== ids.length) {
    const missing = ids.length - rows.length;
    throw new ActionError(
      missing === ids.length && ids.length === 1
        ? 'That statement no longer exists.'
        : plural(missing, 'statement') + ' no longer exist. Refresh and try again.',
      'not-found',
    );
  }
  return rows.map((r) => ({
    id: r.id!,
    creatorId: r.creator_id!,
    brandId: r.brand_id!,
    month: r.month!,
    status: r.status as Status,
    salesBaseCents: toCents(r.sales_base_cents),
    commissionCents: toCents(r.commission_cents),
    retainerCents: toCents(r.retainer_cents),
    adjustmentsCents: toCents(r.adjustments_cents),
    totalCents: toCents(r.total_cents),
    paidOn: r.paid_on,
    payoutMethod: r.payout_method as PayoutMethod | null,
    payoutRef: r.payout_ref,
    creatorName: r.creator_name!,
    creatorEmail: r.creator_email!,
    creatorUserId: r.creator_user_id,
    brandName: r.brand_name!,
  }));
}

/** "Imani Brooks (Haverly Skin, November 2026)", for up to three rows, then "and N more" */
function names(rows: Row[]): string {
  const shown = rows.slice(0, 3).map((r) => `${r.creatorName} (${r.brandName}, ${monthLabel(r.month)})`);
  return shown.join(', ') + (rows.length > 3 ? ` and ${rows.length - 3} more` : '');
}

const brief = (r: Row) => ({ status: r.status, totalCents: r.totalCents });
const statementEntry = (r: Row, action: string, before: object | null, after: object): AuditEntry => ({
  action,
  entityType: 'statement',
  entityId: r.id,
  brandId: r.brandId,
  before: before as Record<string, unknown> | null,
  after: after as Record<string, unknown>,
});

/* ---- shared steps ---- */

/** Sends an approved statement back to review (final, or open if its month is still settling) and works it out
    again, in the caller's transaction. Answers the statement as it now stands. */
async function backToReview(
  tx: Tx,
  viewer: Viewer,
  r: Row,
  cal: { settings: MoneySettings; today: string },
  ip: string | null | undefined,
  cause: string,
): Promise<Row> {
  const win = monthWindow(r.month, cal.today, cal.settings.lockAfterDays);
  await tx.execute(sql`
    update statements set status = ${win.status}::statement_status, approved_by = null, approved_at = null,
      changed_since_approval = null, updated_at = now()
    where id = ${r.id}::uuid and status = 'approved'
  `);
  await computeMonth(r.month, {
    tx,
    today: cal.today,
    settings: cal.settings,
    pairs: [{ creatorId: r.creatorId, brandId: r.brandId }],
    actor: viewer,
    cause,
    ip,
  });
  const [after] = await lockRows(tx, [r.id]);
  await auditMany(tx, viewer, [statementEntry(r, 'statement.unapprove', brief(r), { ...brief(after), cause })], ip);
  return after;
}

/** The creator and brand's next statement after `r` that is still open or final; when there is none, this month's
    (always open: the month is running), created and worked out now. Locked for the caller. */
async function nextOpenStatement(
  tx: Tx,
  viewer: Viewer,
  r: Row,
  cal: { settings: MoneySettings; today: string },
  ip: string | null | undefined,
  cause: string,
): Promise<Row> {
  const next = (await tx.execute(sql`
    select id from statements
    where creator_id = ${r.creatorId}::uuid and brand_id = ${r.brandId}::uuid
      and month > ${r.month + '-01'}::date and status in ('open', 'final')
    order by month limit 1
  `)) as unknown as { id: string }[];
  let nextId = next[0]?.id;
  if (!nextId) {
    const thisMonth = monthOf(cal.today);
    const month = thisMonth > r.month ? thisMonth : shiftMonth(r.month, 1);
    const win = monthWindow(month, cal.today, cal.settings.lockAfterDays);
    await tx.execute(sql`
      insert into statements (creator_id, brand_id, month, status, final_through, computed_at)
      values (${r.creatorId}::uuid, ${r.brandId}::uuid, ${month + '-01'}::date,
        ${win.status}::statement_status, ${win.finalThrough}::date, now())
      on conflict (creator_id, brand_id, month) do nothing
    `);
    const made = (await tx.execute(sql`
      select id, status from statements
      where creator_id = ${r.creatorId}::uuid and brand_id = ${r.brandId}::uuid and month = ${month + '-01'}::date
    `)) as unknown as { id: string; status: Status }[];
    if (!made[0] || (made[0].status !== 'open' && made[0].status !== 'final')) {
      throw new ActionError(`There’s no open statement after ${monthLabel(r.month)} to put this on.`, 'conflict');
    }
    nextId = made[0].id;
    await computeMonth(month, {
      tx,
      today: cal.today,
      settings: cal.settings,
      pairs: [{ creatorId: r.creatorId, brandId: r.brandId }],
      actor: viewer,
      cause,
      ip,
    });
  }
  const [target] = await lockRows(tx, [nextId]);
  if (target.status !== 'open' && target.status !== 'final') {
    throw new ActionError('That statement changed while this was being added. Try again.', 'conflict');
  }
  return target;
}

/** inserts an adjustment and moves its statement's totals (the statement is locked by the caller) */
async function putAdjustment(
  tx: Tx,
  viewer: Viewer,
  target: Row,
  a: { kind: 'refund' | 'adjustment'; amountCents: number; note: string; requestId?: string | null },
): Promise<{ id: string; adjustmentsCents: number; totalCents: number }> {
  const [adj] = await tx
    .insert(adjustments)
    .values({
      statementId: target.id,
      kind: a.kind,
      amountCents: a.amountCents,
      note: a.note,
      requestId: a.requestId ?? null,
      createdBy: viewer.userId,
    })
    .returning({ id: adjustments.id });
  const [u] = (await tx.execute(sql`
    update statements
    set adjustments_cents = adjustments_cents + ${a.amountCents}, total_cents = total_cents + ${a.amountCents},
      updated_at = now()
    where id = ${target.id}::uuid
    returning adjustments_cents::text as adjustments_cents, total_cents::text as total_cents
  `)) as unknown as { adjustments_cents: string; total_cents: string }[];
  return { id: adj.id, adjustmentsCents: toCents(u.adjustments_cents), totalCents: toCents(u.total_cents) };
}

const adjustmentEntry = (
  target: Row,
  put: { id: string; adjustmentsCents: number; totalCents: number },
  a: { kind: string; amountCents: number },
  extra: Record<string, unknown> = {},
): AuditEntry =>
  statementEntry(
    target,
    'adjustment.add',
    { adjustmentsCents: target.adjustmentsCents, totalCents: target.totalCents },
    {
      adjustmentId: put.id,
      kind: a.kind,
      amountCents: a.amountCents,
      adjustmentsCents: put.adjustmentsCents,
      totalCents: put.totalCents,
      ...extra,
    },
  );

/* ---- approve and send back ---- */

/** Approves final statements. Open ones are refused: their month is still settling. */
export async function approveStatements(
  viewer: Viewer,
  ids: readonly string[],
  ctx: Ctx = {},
): Promise<{ changed: number; unchanged: number }> {
  assertAdmin(viewer);
  const list = cleanIds(ids);
  const cal = await calendar(ctx);
  return db().transaction(async (tx) => {
    const rows = await lockRows(tx, list);
    const settling = rows.filter((r) => r.status === 'open');
    if (settling.length) {
      const win = monthWindow(settling[0].month, cal.today, cal.settings.lockAfterDays);
      throw new ActionError(
        `${plural(settling.length, 'statement')} still settling: approve once the month is final, after ${dayLabel(win.finalAfter)}. ${names(settling)}.`,
        'conflict',
      );
    }
    const frozen = rows.filter((r) => r.status === 'locked' || r.status === 'paid');
    if (frozen.length) {
      throw new ActionError(
        `${plural(frozen.length, 'statement')} already locked or paid: ${names(frozen)}.`,
        'conflict',
      );
    }
    const todo = rows.filter((r) => r.status === 'final');
    if (todo.length) {
      await tx.execute(sql`
        update statements set status = 'approved', approved_by = ${viewer.userId}, approved_at = now(),
          changed_since_approval = null, updated_at = now()
        where id = any(${uuidArray(todo.map((r) => r.id))}) and status = 'final'
      `);
    }
    await auditMany(
      tx,
      viewer,
      todo.map((r) =>
        statementEntry(r, 'statement.approve', brief(r), { status: 'approved', totalCents: r.totalCents }),
      ),
      ctx.ip,
    );
    return { changed: todo.length, unchanged: rows.length - todo.length };
  });
}

/** Sends an approved statement back to review: it becomes final (or open) again and is recomputed at once. */
export async function unapproveStatement(
  viewer: Viewer,
  id: string,
  ctx: Ctx = {},
): Promise<{ status: 'open' | 'final'; totalCents: number }> {
  assertAdmin(viewer);
  const [sid] = cleanIds([id]);
  const cal = await calendar(ctx);
  return db().transaction(async (tx) => {
    const [r] = await lockRows(tx, [sid]);
    if (r.status !== 'approved') {
      throw new ActionError(
        r.status === 'locked' || r.status === 'paid'
          ? 'That statement is locked: it can’t go back to review.'
          : 'Only an approved statement can go back to review.',
        'conflict',
      );
    }
    const after = await backToReview(tx, viewer, r, cal, ctx.ip, 'admin');
    return { status: after.status as 'open' | 'final', totalCents: after.totalCents };
  });
}

/* ---- lock ---- */

/** A lock is for good, so the month's figures must be in: every brand on these statements needs a good Amazon sync from
    after its last day's 14-day window closed. A brand whose connection was ended on purpose is past waiting for. */
async function refuseStale(tx: Tx, month: string, rows: Row[]) {
  const closed = addDays(parseMonth(month).last, ATTRIBUTION_DAYS + 1);
  const brandIds = [...new Set(rows.map((r) => r.brandId))];
  const stale = (await tx.execute(sql`
    select b.name, to_char(a.last_good_sync_at, 'YYYY-MM-DD') as last_good
    from amazon_connections a join brands b on b.id = a.brand_id
    where a.brand_id = any(${uuidArray(brandIds)}) and a.status in ('connected', 'failed', 'expired')
      and a.profile_id is not null and (a.last_good_sync_at is null or a.last_good_sync_at < ${closed}::date)
    order by b.name`)) as unknown as { name: string; last_good: string | null }[];
  if (!stale.length) return;
  throw new ActionError(
    stale.map((s) => s.name).join(', ') +
      (stale[0].last_good
        ? ' last had figures from Amazon on ' + dayLabel(stale[0].last_good)
        : ' has never had figures from Amazon') +
      `, so ${monthLabel(month)} may be missing sales. Get its sync working first (Sync), or disconnect Amazon Ads if it isn’t coming back.`,
    'conflict',
  );
}

/** Locks approved statements whose month is ready to lock. One whose figures changed after it was approved (Amazon
    restated its sales) is refused: send it back to review, check it, approve it again. A negative statement locks
    at $0 and its balance is carried forward. */
export async function lockStatements(
  viewer: Viewer,
  ids: readonly string[],
  ctx: Ctx = {},
): Promise<{ changed: number; unchanged: number; carriedForward: number }> {
  assertAdmin(viewer);
  const list = cleanIds(ids);
  const cal = await calendar(ctx);
  return db().transaction(async (tx) => {
    const rows = await lockRows(tx, list);
    const notApproved = rows.filter((r) => r.status === 'open' || r.status === 'final');
    if (notApproved.length) throw new ActionError(`Approve these first: ${names(notApproved)}.`, 'conflict');
    const paid = rows.filter((r) => r.status === 'paid');
    if (paid.length)
      throw new ActionError(`${plural(paid.length, 'statement')} already paid: ${names(paid)}.`, 'conflict');
    const todo = rows.filter((r) => r.status === 'approved');

    const byMonth = new Map<string, Row[]>();
    for (const r of todo) byMonth.set(r.month, [...(byMonth.get(r.month) ?? []), r]);
    for (const [month, monthRows] of byMonth) {
      const win = monthWindow(month, cal.today, cal.settings.lockAfterDays);
      if (!win.lockReady) {
        throw new ActionError(`${monthLabel(month)} is ready to lock after ${dayLabel(win.lockAfter)}.`, 'conflict');
      }
      await refuseStale(tx, month, monthRows);
      const fresh = await workOutFigures(
        tx,
        win,
        cal.settings,
        { pairs: monthRows.map((r) => ({ creatorId: r.creatorId, brandId: r.brandId })) },
        monthRows,
      );
      const changed = monthRows.filter((r) => {
        const f = fresh.get(pairKey(r))!;
        return (
          f.salesBaseCents !== r.salesBaseCents ||
          f.commissionCents !== r.commissionCents ||
          f.retainerCents !== r.retainerCents
        );
      });
      if (changed.length) {
        throw new ActionError(
          `${plural(changed.length, 'statement')} changed after approval (Amazon restated sales or a rule changed): ${names(changed)}. Send ${changed.length === 1 ? 'it' : 'them'} back to review, check, and approve again.`,
          'conflict',
        );
      }
    }

    // negative months lock at $0: the balance moves to the next open statement
    const entries: AuditEntry[] = [];
    let carried = 0;
    for (const r of todo.filter((x) => x.totalCents < 0)) {
      const balance = r.totalCents;
      const target = await nextOpenStatement(tx, viewer, r, cal, ctx.ip, 'carry-forward');
      const out = {
        kind: 'adjustment' as const,
        amountCents: -balance,
        note: `Carried forward to ${monthLabel(target.month)}`,
      };
      const putOut = await putAdjustment(tx, viewer, r, out);
      entries.push(adjustmentEntry(r, putOut, out, { cause: 'carry-forward', carriedTo: target.id }));
      const into = {
        kind: 'adjustment' as const,
        amountCents: balance,
        note: `Carried forward from ${monthLabel(r.month)}`,
      };
      const putIn = await putAdjustment(tx, viewer, target, into);
      entries.push(adjustmentEntry(target, putIn, into, { cause: 'carry-forward', routedFrom: r.id }));
      r.adjustmentsCents = putOut.adjustmentsCents;
      r.totalCents = putOut.totalCents;
      carried++;
    }

    if (todo.length) {
      await tx.execute(sql`
        update statements set status = 'locked', locked_by = ${viewer.userId}, locked_at = now(), updated_at = now()
        where id = any(${uuidArray(todo.map((r) => r.id))}) and status = 'approved'
      `);
    }
    for (const r of todo) {
      entries.push(
        statementEntry(r, 'statement.lock', { status: 'approved' }, { status: 'locked', totalCents: r.totalCents }),
      );
    }
    await auditMany(tx, viewer, entries, ctx.ip);
    await queueStatementNotices(tx, 'locked', todo);
    await emitStatementEvents(tx, 'statement.locked', todo);
    return { changed: todo.length, unchanged: rows.length - todo.length, carriedForward: carried };
  });
}

/** one subscription event per month for statements that just locked or were paid (nothing when no endpoint is set) */
async function emitStatementEvents(
  tx: Tx,
  type: 'statement.locked' | 'statement.paid',
  rows: readonly Row[],
  extra: Record<string, unknown> = {},
): Promise<void> {
  const byMonth = new Map<string, Row[]>();
  for (const r of rows) byMonth.set(r.month, [...(byMonth.get(r.month) ?? []), r]);
  for (const [month, list] of byMonth) {
    await emitEvent(tx, type, {
      month,
      statementIds: list.map((r) => r.id),
      count: list.length,
      totalCents: list.reduce((n, r) => n + r.totalCents, 0),
      ...extra,
    });
  }
}

/* ---- payouts ---- */

export interface PayoutInput {
  ids: readonly string[];
  /** the day the money was sent, YYYY-MM-DD */
  paidOn: string;
  method: PayoutMethod;
  /** the transfer or batch reference from PayPal, the bank or Wise */
  reference: string;
}

export interface BatchSummary {
  id: string;
  /** "2026-11" */
  month: string;
  method: PayoutMethod;
  reference: string;
  paidOn: string;
  /** the batch's whole total, including statements recorded on it earlier with the same reference */
  totalCents: number;
  /** statements this call added to the batch */
  statements: number;
}

/** Records a payout AIC already sent for locked statements: one batch per month, method and reference, with the
    total, and the statements marked paid. A $0 statement is marked paid with no batch; a negative one is refused.
    A statement already paid with the same date, method and reference is left alone (a second click); one paid
    differently is refused. */
export async function markPaid(
  viewer: Viewer,
  input: PayoutInput,
  ctx: Ctx = {},
): Promise<{ changed: number; unchanged: number; settledAtZero: number; batches: BatchSummary[] }> {
  assertAdmin(viewer);
  const list = cleanIds(input.ids);
  const reference = input.reference.trim();
  if (!reference) throw new ActionError('Enter the payout reference.');
  if (reference.length > 100 || /[\u0000-\u001f\u007f]/.test(reference)) {
    throw new ActionError('Use a reference of up to 100 letters, numbers and dashes.');
  }
  if (!Object.hasOwn(PAYOUT_METHOD_LABEL, input.method)) throw new ActionError('Choose PayPal, bank transfer or Wise.');
  if (!isRealDate(input.paidOn)) throw new ActionError('Use a date like 2026-12-20.');
  const cal = await calendar(ctx);
  // a day's grace for an admin whose own date is ahead of the money timezone's
  if (input.paidOn > addDays(cal.today, 1)) throw new ActionError('The paid-on date can’t be in the future.');

  return db().transaction(async (tx) => {
    const rows = await lockRows(tx, list);
    const same = (r: Row) => r.paidOn === input.paidOn && r.payoutMethod === input.method && r.payoutRef === reference;
    const paidElsewhere = rows.filter((r) => r.status === 'paid' && !same(r));
    if (paidElsewhere.length) {
      throw new ActionError(
        `${plural(paidElsewhere.length, 'statement')} already paid: ${names(paidElsewhere)}.`,
        'conflict',
      );
    }
    const unlocked = rows.filter((r) => r.status !== 'locked' && r.status !== 'paid');
    if (unlocked.length)
      throw new ActionError(`Lock these before recording the payout: ${names(unlocked)}.`, 'conflict');
    const negative = rows.filter((r) => r.status === 'locked' && r.totalCents < 0);
    if (negative.length) throw new ActionError(`Nothing negative is paid: ${names(negative)}.`, 'conflict');
    const early = rows.filter((r) => input.paidOn < r.month + '-01');
    if (early.length) throw new ActionError(`The paid-on date is before the statement’s month: ${names(early)}.`);
    const todo = rows.filter((r) => r.status === 'locked');
    const zero = todo.filter((r) => r.totalCents === 0);
    const owed = todo.filter((r) => r.totalCents > 0);

    const entries: AuditEntry[] = [];
    const paidAfter = (r: Row, batchId: string | null) => ({
      status: 'paid',
      totalCents: r.totalCents,
      paidOn: input.paidOn,
      method: input.method,
      reference,
      batchId,
    });
    const byMonth = new Map<string, Row[]>();
    for (const r of owed) byMonth.set(r.month, [...(byMonth.get(r.month) ?? []), r]);
    const batches: BatchSummary[] = [];
    for (const [month, monthRows] of byMonth) {
      const sum = monthRows.reduce((s, r) => s + r.totalCents, 0);
      // one batch per month, method and reference (payout_batches_uq): serialise the find-or-create on that key, so
      // two admins recording the same payout at once add to one batch instead of one failing on the unique key
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${'payout:' + month + ':' + input.method + ':' + reference}, 0))`,
      );
      const found = (await tx.execute(sql`
        select id, paid_on::text as paid_on, total_cents::text as total_cents from payout_batches
        where month = ${month + '-01'}::date and method = ${input.method}::payout_method and reference = ${reference}
        for update
      `)) as unknown as { id: string; paid_on: string; total_cents: string }[];
      let batchId: string;
      let before: number | null = null;
      if (found.length) {
        if (found[0].paid_on !== input.paidOn) {
          throw new ActionError(
            `Reference ${reference} was already used for a ${PAYOUT_METHOD_LABEL[input.method]} payout on ${dayLabel(found[0].paid_on)}.`,
            'conflict',
          );
        }
        batchId = found[0].id;
        before = toCents(found[0].total_cents);
        await tx.execute(sql`update payout_batches set total_cents = total_cents + ${sum} where id = ${batchId}::uuid`);
      } else {
        const [b] = await tx
          .insert(payoutBatches)
          .values({
            month: month + '-01',
            method: input.method,
            reference,
            paidOn: input.paidOn,
            totalCents: sum,
            createdBy: viewer.userId,
          })
          .returning({ id: payoutBatches.id });
        batchId = b.id;
      }
      await tx.execute(sql`
        update statements set status = 'paid', paid_on = ${input.paidOn}::date,
          payout_method = ${input.method}::payout_method, payout_ref = ${reference},
          payout_batch_id = ${batchId}::uuid, updated_at = now()
        where id = any(${uuidArray(monthRows.map((r) => r.id))}) and status = 'locked'
      `);
      const totalCents = (before ?? 0) + sum;
      entries.push({
        action: before === null ? 'payout_batch.create' : 'payout_batch.add',
        entityType: 'payout_batch',
        entityId: batchId,
        before: before === null ? null : { totalCents: before },
        after: {
          month,
          method: input.method,
          reference,
          paidOn: input.paidOn,
          totalCents,
          statements: monthRows.length,
        },
      });
      for (const r of monthRows) entries.push(statementEntry(r, 'statement.pay', brief(r), paidAfter(r, batchId)));
      batches.push({
        id: batchId,
        month,
        method: input.method,
        reference,
        paidOn: input.paidOn,
        totalCents,
        statements: monthRows.length,
      });
    }
    if (zero.length) {
      // settled at $0: paid fields for the record, no batch (no money moved)
      await tx.execute(sql`
        update statements set status = 'paid', paid_on = ${input.paidOn}::date,
          payout_method = ${input.method}::payout_method, payout_ref = ${reference}, updated_at = now()
        where id = any(${uuidArray(zero.map((r) => r.id))}) and status = 'locked'
      `);
      for (const r of zero) entries.push(statementEntry(r, 'statement.pay', brief(r), paidAfter(r, null)));
    }
    await auditMany(tx, viewer, entries, ctx.ip);
    await queueStatementNotices(
      tx,
      'paid',
      owed.map((r) => ({ ...r, paidOn: input.paidOn, payoutMethod: input.method, payoutRef: reference })),
    );
    await emitStatementEvents(tx, 'statement.paid', todo, { paidOn: input.paidOn });
    return { changed: todo.length, unchanged: rows.length - todo.length, settledAtZero: zero.length, batches };
  });
}

/* ---- recompute on demand ---- */

/** An admin's "recompute now" for a month (every brand), written to the audit log. */
export async function recomputeStatements(viewer: Viewer, month: string, ctx: Ctx = {}) {
  assertAdmin(viewer);
  let key: string;
  try {
    key = parseMonth(month).key;
  } catch {
    throw new ActionError('Choose a month.');
  }
  const r = await computeMonth(key, {
    today: ctx.today,
    settings: ctx.settings,
    actor: viewer,
    cause: 'admin',
    ip: ctx.ip,
  });
  await db().transaction((tx) =>
    auditMany(
      tx,
      viewer,
      [
        {
          action: 'statements.recompute',
          entityType: 'statement',
          after: { month: r.month, status: r.status, statements: r.statements, created: r.created, skipped: r.skipped },
        },
      ],
      ctx.ip,
    ),
  );
  return r;
}

/* ---- refunds and adjustments ---- */

export interface AdjustmentInput {
  statementId: string;
  /** refund: always taken off (the amount's sign is ignored); adjustment: signed as given */
  kind: 'refund' | 'adjustment';
  amountCents: number;
  /** shown on the creator's statement */
  note: string;
  /** the form's one-time id: sending the same one again answers with the first adjustment instead of adding another */
  requestId?: string | null;
}

export interface AdjustmentResult {
  adjustmentId: string;
  /** the statement it went on */
  statementId: string;
  /** "2026-12" */
  month: string;
  /** true when the statement asked for was locked or paid and it went on the next open one */
  routed: boolean;
  /** true when the statement was approved and went back to review (approve it again before locking) */
  sentBack: boolean;
  amountCents: number;
  totalCents: number;
  /** one line for the screen: what happened */
  message: string;
}

function adjustmentMessage(a: {
  kind: string;
  amountCents: number;
  totalCents: number;
  month: string;
  routedFrom?: { month: string; status: string } | null;
  sentBack: boolean;
}): string {
  const what =
    a.kind === 'refund' ? 'refund of ' + formatCents(-a.amountCents) : 'adjustment of ' + formatCents(a.amountCents);
  const total = `The total is now ${formatCents(a.totalCents)}.`;
  if (a.routedFrom) {
    return `${monthLabel(a.routedFrom.month)} is ${a.routedFrom.status}, so the ${what} went on ${monthLabel(a.month)}’s statement. Its total is now ${formatCents(a.totalCents)}.`;
  }
  return (
    `${what[0].toUpperCase() + what.slice(1)} added.` +
    (a.sentBack ? ' The statement went back to review: approve it again before locking.' : '') +
    ' ' +
    total
  );
}

/** the answer for an adjustment already made with this request id (a double submit) */
async function priorAdjustment(requestId: string, askedId: string): Promise<AdjustmentResult | null> {
  const rows = (await db().execute(sql`
    select a.id, a.kind, a.amount_cents::text as amount, a.statement_id, to_char(s.month, 'YYYY-MM') as month,
      s.total_cents::text as total, to_char(asked.month, 'YYYY-MM') as asked_month, asked.status as asked_status
    from adjustments a
    join statements s on s.id = a.statement_id
    left join statements asked on asked.id = ${askedId}::uuid
    where a.request_id = ${requestId}::uuid
  `)) as unknown as Record<string, string | null>[];
  const a = rows[0];
  if (!a) return null;
  const routed = a.statement_id !== askedId;
  const amountCents = toCents(a.amount);
  const totalCents = toCents(a.total);
  return {
    adjustmentId: a.id!,
    statementId: a.statement_id!,
    month: a.month!,
    routed,
    sentBack: false,
    amountCents,
    totalCents,
    message: adjustmentMessage({
      kind: a.kind!,
      amountCents,
      totalCents,
      month: a.month!,
      routedFrom: routed && a.asked_month ? { month: a.asked_month, status: a.asked_status! } : null,
      sentBack: false,
    }),
  };
}

/** Adds a refund or adjustment to an open, final or approved statement; an approved one goes back to review in the
    same transaction. On a locked or paid one it goes on the same creator and brand's next statement that is still
    open or final, which is created (and worked out) when there is none, and the answer says so. */
export async function addAdjustment(viewer: Viewer, input: AdjustmentInput, ctx: Ctx = {}): Promise<AdjustmentResult> {
  assertAdmin(viewer);
  const [sid] = cleanIds([input.statementId]);
  if (input.kind !== 'refund' && input.kind !== 'adjustment') throw new ActionError('Choose refund or adjustment.');
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents === 0)
    throw new ActionError('Enter an amount other than zero.');
  if (Math.abs(input.amountCents) > 100_000_000_00) throw new ActionError('That amount is too large.');
  const amount = input.kind === 'refund' ? -Math.abs(input.amountCents) : input.amountCents;
  const note = input.note.trim();
  if (!note) throw new ActionError('Add a note for the creator: it shows on their statement.');
  if (note.length > 200) throw new ActionError('Keep the note under 200 characters.');
  const requestId = input.requestId ? input.requestId.trim().toLowerCase() : null;
  if (requestId && !isUuid(requestId)) throw new ActionError('Refresh the page and try again.');
  if (requestId) {
    const prior = await priorAdjustment(requestId, sid);
    if (prior) return prior;
  }
  const cal = await calendar(ctx);

  try {
    return await db().transaction(async (tx) => {
      const [asked] = await lockRows(tx, [sid]);
      const routed = asked.status === 'locked' || asked.status === 'paid';
      let target = routed ? await nextOpenStatement(tx, viewer, asked, cal, ctx.ip, 'adjustment') : asked;
      const sentBack = target.status === 'approved';
      if (sentBack) target = await backToReview(tx, viewer, target, cal, ctx.ip, 'adjustment');
      const a = { kind: input.kind, amountCents: amount, note, requestId };
      const put = await putAdjustment(tx, viewer, target, a);
      await auditMany(tx, viewer, [adjustmentEntry(target, put, a, routed ? { routedFrom: asked.id } : {})], ctx.ip);
      return {
        adjustmentId: put.id,
        statementId: target.id,
        month: target.month,
        routed,
        sentBack,
        amountCents: amount,
        totalCents: put.totalCents,
        message: adjustmentMessage({
          kind: input.kind,
          amountCents: amount,
          totalCents: put.totalCents,
          month: target.month,
          routedFrom: routed ? { month: asked.month, status: asked.status } : null,
          sentBack,
        }),
      };
    });
  } catch (err) {
    // two clicks at once: the second lost the race on the request id, so it answers with the first
    if (requestId && isUniqueViolation(err)) {
      const prior = await priorAdjustment(requestId, sid);
      if (prior) return prior;
    }
    throw err;
  }
}
