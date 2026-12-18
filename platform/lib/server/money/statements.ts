/* AIC Creator Platform: working out the monthly statements, one per creator per brand per month.

   computeMonth() recomputes every creator and brand with sales or a retainer in the month (and every statement that
   already exists for it, so one whose sales were restated away goes down to zero instead of standing still):
   - one SQL query adds up the month's sales per campaign, placement, the rules in force (creator's campaign terms,
     creator, campaign, brand, platform) and settling or final, so the work grows with the number of links, not days;
   - pickRates() prices each sum; lines group by placement and rate, each rounded once (half up, in cents);
   - sales on links Amazon still hides (under 10 clicks) are the creator's too: their own line, with no placement, at
     the lowest rate of the links they could have come from (hidden.ts);
   - retainers follow the creator's active campaigns that month (lib/server/money/rules.ts);
   - statements are written in transactions of up to 1,000, as open or final by the 14-day window, with the line
     snapshot, finalThrough, settlingSalesCents and computedAt, and one audit row per statement whose total changed
     (one insert per batch, with the run's cause).
   Only open and final statements change. Approved ones keep their figures until they are sent back to review, but
   one whose figures no longer match (Amazon restated its sales, a rule changed) gets changedSinceApproval set, and
   cleared again if they come back into line; lock refuses it either way. Locked and paid ones are frozen by the
   database. Running it twice gives the same statements. */
import 'server-only';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import type { AuditEntry } from '../audit';
import { db } from '../db';
import { ActionError, type Viewer } from '../viewer';
import { auditMany } from './bulk';
import { getMoneySettings, type MoneySettings } from './config';
import { monthLabel, monthWindow, todayIn, type MonthWindow } from './dates';
import { hiddenRateBps, hiddenRows } from './hidden';
import { addCents, commissionCents, toCents } from './maths';
import { activeKey, loadRuleBook, pickRates, type ActiveCampaigns, type Placement } from './rules';
import { jsonRows, uuidArray } from './sqlx';

export interface Pair {
  creatorId: string;
  brandId: string;
}

export interface LineFigures {
  /** null: links Amazon hides until they have 10 clicks (hidden.ts) */
  placement: Placement | null;
  rateBps: number;
  baseCents: number;
  amountCents: number;
}

export interface StatementFigures extends Pair {
  salesBaseCents: number;
  settlingSalesCents: number;
  commissionCents: number;
  retainerCents: number;
  lines: LineFigures[];
}

/** which statements to work on: every brand (default), some brands, or some creator and brand pairs */
export interface Scope {
  brandIds?: string[];
  pairs?: Pair[];
}

export const pairKey = (p: Pair): string => activeKey(p.creatorId, p.brandId);

const PLACEMENT_ORDER: Record<Placement, number> = {
  manychat: 0,
  'manychat-growth': 1,
  'link-in-bio': 2,
  'facebook-bio-button': 3,
};
/** the line with no placement comes last */
const orderOf = (p: Placement | null) => (p ? PLACEMENT_ORDER[p] : 4);
const CHUNK = 1_000;

const unique = (xs: string[]) => [...new Set(xs)];

function scopeIds(scope: Scope) {
  return {
    brandIds: scope.pairs ? unique(scope.pairs.map((p) => p.brandId)) : scope.brandIds,
    creatorIds: scope.pairs ? unique(scope.pairs.map((p) => p.creatorId)) : undefined,
    wanted: scope.pairs ? new Set(scope.pairs.map(pairKey)) : null,
  };
}

type SalesRow = {
  creator_id: string;
  brand_id: string;
  campaign_id: string;
  placement: Placement;
  cc_rule: string | null;
  own_rule: string | null;
  campaign_rule: string | null;
  brand_rule: string | null;
  platform_rule: string | null;
  settling: boolean;
  base: string;
};

/** The campaigns each creator is active on in the month: enrolment 'active' and joined by the month's
    last day (in the money timezone), the campaign's dates overlapping the month, the creator not inactive, the brand
    not archived. */
export async function activeCampaigns(
  q: Db | Tx,
  win: MonthWindow,
  settings: MoneySettings,
  scope: Scope = {},
): Promise<Map<string, string[]>> {
  const { first, last } = win.month;
  const { brandIds, creatorIds, wanted } = scopeIds(scope);
  const out = new Map<string, string[]>();
  if (brandIds && !brandIds.length) return out;
  const rows = (await q.execute(sql`
    select cc.creator_id, c.brand_id, cc.campaign_id
    from campaign_creators cc
    join campaigns c on c.id = cc.campaign_id
    join creators cr on cr.id = cc.creator_id
    join brands b on b.id = c.brand_id
    where cc.status = 'active'
      and (cc.joined_at at time zone ${settings.timezone})::date <= ${last}::date
      and c.starts_on <= ${last}::date and (c.ends_on is null or c.ends_on >= ${first}::date)
      and cr.status <> 'inactive' and b.archived_at is null
      ${brandIds ? sql`and c.brand_id = any(${uuidArray(brandIds)})` : sql``}
      ${creatorIds ? sql`and cc.creator_id = any(${uuidArray(creatorIds)})` : sql``}
  `)) as unknown as { creator_id: string; brand_id: string; campaign_id: string }[];
  for (const r of rows) {
    const key = activeKey(r.creator_id, r.brand_id);
    if (wanted && !wanted.has(key)) continue;
    out.set(key, [...(out.get(key) ?? []), r.campaign_id]);
  }
  return out;
}

/** The month's figures for each creator and brand as the data stands, without writing anything. Pairs with sales or
    a retainer are included, plus `include` (worked out even with neither, at zero). */
export async function workOutFigures(
  q: Db | Tx,
  win: MonthWindow,
  settings: MoneySettings,
  scope: Scope = {},
  include: readonly Pair[] = [],
): Promise<Map<string, StatementFigures>> {
  const { first, last } = win.month;
  const out = new Map<string, StatementFigures>();
  const { brandIds, creatorIds, wanted } = scopeIds(scope);
  if (brandIds && !brandIds.length) return out;

  const book = await loadRuleBook(q, { through: last, brandIds });
  const active: ActiveCampaigns = await activeCampaigns(q, win, settings, scope);
  const base = settings.base === 'total' ? sql`d.total_sales_cents` : sql`d.sales_cents`;
  const ruleScope = brandIds ? sql`and (brand_id is null or brand_id = any(${uuidArray(brandIds)}))` : sql``;
  const brandScope = brandIds ? sql`and l.brand_id = any(${uuidArray(brandIds)})` : sql``;
  const creatorScope = creatorIds ? sql`and l.creator_id = any(${uuidArray(creatorIds)})` : sql``;

  // Each rule is in force from its effectiveFrom until the next rule of the same scope (brand, campaign, creator)
  // starts: the same "latest on or before the day" as ruleInForce, so a day joins at most one rule of each kind.
  // The five kinds are kept apart so each join only looks through its own rules (the platform's join every row).
  const rows = (await q.execute(sql`
    with periods as (
      select id, brand_id, campaign_id, creator_id, effective_from as from_day,
             lead(effective_from) over (partition by brand_id, campaign_id, creator_id order by effective_from) as to_day
      from commission_rules
      where effective_from <= ${last}::date ${ruleScope}
    ),
    cc_periods as materialized (
      select * from periods where brand_id is not null and campaign_id is not null and creator_id is not null
    ),
    own_periods as materialized (
      select * from periods where brand_id is not null and campaign_id is null and creator_id is not null
    ),
    campaign_periods as materialized (
      select * from periods where brand_id is not null and campaign_id is not null and creator_id is null
    ),
    brand_periods as materialized (
      select * from periods where brand_id is not null and campaign_id is null and creator_id is null
    ),
    platform_periods as materialized (
      select * from periods where brand_id is null and campaign_id is null and creator_id is null
    )
    select l.creator_id, l.brand_id, l.campaign_id, l.placement,
           cc.id as cc_rule, own.id as own_rule, cr.id as campaign_rule, br.id as brand_rule, pf.id as platform_rule,
           (d.day >= ${win.settlingFrom}::date) as settling,
           sum(${base})::text as base
    from link_daily_metrics d
    join tracking_links l on l.id = d.link_id
    left join cc_periods cc on cc.campaign_id = l.campaign_id and cc.creator_id = l.creator_id
      and cc.brand_id = l.brand_id and d.day >= cc.from_day and (cc.to_day is null or d.day < cc.to_day)
    left join own_periods own on own.brand_id = l.brand_id and own.creator_id = l.creator_id
      and d.day >= own.from_day and (own.to_day is null or d.day < own.to_day)
    left join campaign_periods cr on cr.campaign_id = l.campaign_id and cr.brand_id = l.brand_id
      and d.day >= cr.from_day and (cr.to_day is null or d.day < cr.to_day)
    left join brand_periods br on br.brand_id = l.brand_id
      and d.day >= br.from_day and (br.to_day is null or d.day < br.to_day)
    left join platform_periods pf on d.day >= pf.from_day and (pf.to_day is null or d.day < pf.to_day)
    where d.day >= ${first}::date and d.day <= ${last}::date ${brandScope} ${creatorScope}
    group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10
    having sum(${base}) <> 0
  `)) as unknown as SalesRow[];

  const lineMaps = new Map<string, Map<string, LineFigures>>();
  const entry = (p: Pair): StatementFigures => {
    const key = pairKey(p);
    let f = out.get(key);
    if (!f) {
      f = {
        creatorId: p.creatorId,
        brandId: p.brandId,
        salesBaseCents: 0,
        settlingSalesCents: 0,
        commissionCents: 0,
        retainerCents: 0,
        lines: [],
      };
      out.set(key, f);
      lineMaps.set(key, new Map());
    }
    return f;
  };
  const addSales = (p: Pair, placement: Placement | null, rate: number, cents: number, settling: boolean) => {
    const f = entry(p);
    f.salesBaseCents = addCents(f.salesBaseCents, cents);
    if (settling) f.settlingSalesCents = addCents(f.settlingSalesCents, cents);
    const lines = lineMaps.get(pairKey(p))!;
    const lk = (placement ?? 'hidden') + ':' + rate;
    const line = lines.get(lk) ?? { placement, rateBps: rate, baseCents: 0, amountCents: 0 };
    line.baseCents = addCents(line.baseCents, cents);
    lines.set(lk, line);
  };

  for (const r of rows) {
    const p = { creatorId: r.creator_id, brandId: r.brand_id };
    if (wanted && !wanted.has(pairKey(p))) continue;
    const ids = [r.cc_rule, r.own_rule, r.campaign_rule, r.brand_rule, r.platform_rule];
    const [creatorCampaign, own, campaignRule, brand, platform] = ids.map((id) => book.rule(id));
    // the rules were read in a separate query: one added in between would be priced wrongly, so stop and retry
    if (ids.some((id, i) => id && ![creatorCampaign, own, campaignRule, brand, platform][i])) {
      throw new Error('commission rules changed while statements were being worked out; run it again');
    }
    const terms = pickRates({
      creatorCampaign,
      own,
      campaignRule,
      campaign: book.campaign(r.campaign_id, r.brand_id),
      brand,
      platform,
    });
    addSales(p, r.placement, terms.rates[r.placement], toCents(r.base), r.settling);
  }

  // sales on links Amazon still hides: few rows, so each is priced on its own day from the rules already loaded
  const hidden = await hiddenRows(q, {
    from: first,
    to: last,
    base: settings.base,
    brandIds,
    creatorIds,
    salesOnly: true,
  });
  for (const h of hidden) {
    if (wanted && !wanted.has(pairKey(h))) continue;
    addSales(h, null, hiddenRateBps(book.ratesFor(h).rates, h.could), h.baseCents, h.day >= win.settlingFrom);
  }

  for (const r of book.retainers(first, active)) {
    if (!wanted || wanted.has(pairKey(r))) entry(r);
  }
  for (const p of include) {
    if (!wanted || wanted.has(pairKey(p))) entry(p);
  }

  for (const [key, f] of out) {
    f.lines = [...lineMaps.get(key)!.values()]
      .filter((l) => l.baseCents !== 0)
      .map((l) => ({ ...l, amountCents: commissionCents(l.baseCents, l.rateBps) }))
      .sort((a, b) => orderOf(a.placement) - orderOf(b.placement) || b.rateBps - a.rateBps);
    f.commissionCents = f.lines.reduce((s, l) => addCents(s, l.amountCents), 0);
    f.retainerCents = book.retainerFor({
      creatorId: f.creatorId,
      brandId: f.brandId,
      firstDay: first,
      activeCampaignIds: active.get(key) ?? [],
    }).cents;
  }
  return out;
}

type ExistingRow = {
  id: string;
  creator_id: string;
  brand_id: string;
  status: string;
  sales_base_cents: string;
  commission_cents: string;
  retainer_cents: string;
  total_cents: string;
  changed: boolean;
};

async function existingStatements(q: Db | Tx, first: string, scope: Scope): Promise<ExistingRow[]> {
  const { brandIds, creatorIds, wanted } = scopeIds(scope);
  if (brandIds && !brandIds.length) return [];
  const rows = (await q.execute(sql`
    select id, creator_id, brand_id, status, sales_base_cents::text as sales_base_cents,
      commission_cents::text as commission_cents, retainer_cents::text as retainer_cents,
      total_cents::text as total_cents, changed_since_approval is not null as changed
    from statements
    where month = ${first}::date
      ${brandIds ? sql`and brand_id = any(${uuidArray(brandIds)})` : sql``}
      ${creatorIds ? sql`and creator_id = any(${uuidArray(creatorIds)})` : sql``}
  `)) as unknown as ExistingRow[];
  return wanted ? rows.filter((r) => wanted.has(pairKey({ creatorId: r.creator_id, brandId: r.brand_id }))) : rows;
}

/** who and why, for the audit rows of statements whose total a run changed */
export interface RunCause {
  actor?: Pick<Viewer, 'userId' | 'role'> | null;
  /** 'schedule', 'sync', 'admin', 'unapprove', 'adjustment', 'carry-forward'... */
  cause?: string;
  ip?: string | null;
}

/** writes one batch of statements (open or final only) with their lines; answers how many were created and updated */
async function writeBatch(
  tx: Tx,
  win: MonthWindow,
  batch: StatementFigures[],
  oldTotals: ReadonlyMap<string, number>,
  why: RunCause,
): Promise<{ created: number; updated: number }> {
  const values = batch.map((f) => ({
    creator_id: f.creatorId,
    brand_id: f.brandId,
    sales_base: f.salesBaseCents,
    settling: f.settlingSalesCents,
    commission: f.commissionCents,
    retainer: f.retainerCents,
  }));
  // The adjustments already on a statement stay; its total follows. ON CONFLICT reads the locked, latest row, so an
  // adjustment committed while this waited is counted.
  const written = (await tx.execute(sql`
    insert into statements as s (creator_id, brand_id, month, status, sales_base_cents, settling_sales_cents,
      commission_cents, retainer_cents, adjustments_cents, total_cents, final_through, computed_at, updated_at)
    select v.creator_id, v.brand_id, ${win.month.first}::date, ${win.status}::statement_status, v.sales_base,
      v.settling, v.commission, v.retainer, 0, v.commission + v.retainer, ${win.finalThrough}::date, now(), now()
    from jsonb_to_recordset(${jsonRows(values)}) as v(creator_id uuid, brand_id uuid, sales_base bigint,
      settling bigint, commission bigint, retainer bigint)
    order by v.creator_id, v.brand_id
    on conflict (creator_id, brand_id, month) do update set
      status = excluded.status,
      sales_base_cents = excluded.sales_base_cents,
      settling_sales_cents = excluded.settling_sales_cents,
      commission_cents = excluded.commission_cents,
      retainer_cents = excluded.retainer_cents,
      total_cents = excluded.commission_cents + excluded.retainer_cents + s.adjustments_cents,
      final_through = excluded.final_through,
      computed_at = excluded.computed_at,
      updated_at = now()
    where s.status in ('open', 'final')
    returning s.id, s.creator_id, s.brand_id, (s.xmax = 0) as inserted
  `)) as unknown as { id: string; creator_id: string; brand_id: string; inserted: boolean }[];
  if (!written.length) return { created: 0, updated: 0 };

  const idOf = new Map(written.map((w) => [pairKey({ creatorId: w.creator_id, brandId: w.brand_id }), w.id]));
  const ids = written.map((w) => w.id);
  const lines = batch.flatMap((f) => {
    const id = idOf.get(pairKey(f));
    return id
      ? f.lines.map((l) => ({
          statement_id: id,
          placement: l.placement,
          rate_bps: l.rateBps,
          base_cents: l.baseCents,
          amount_cents: l.amountCents,
        }))
      : [];
  });
  await tx.execute(sql`delete from statement_lines where statement_id = any(${uuidArray(ids)})`);
  if (lines.length) {
    await tx.execute(sql`
      insert into statement_lines (statement_id, placement, rate_bps, base_cents, amount_cents)
      select v.statement_id, v.placement::placement, v.rate_bps, v.base_cents, v.amount_cents
      from jsonb_to_recordset(${jsonRows(lines)}) as v(statement_id uuid, placement text, rate_bps integer,
        base_cents bigint, amount_cents bigint)
    `);
  }
  // keep each statement's adjustments total equal to its adjustments (a separate statement, so it sees every
  // committed adjustment; the rows are locked by the upsert above), and read the totals as they now stand
  const totals = (await tx.execute(sql`
    with a as (
      select st.id, coalesce(sum(adj.amount_cents), 0)::bigint as total
      from statements st left join adjustments adj on adj.statement_id = st.id
      where st.id = any(${uuidArray(ids)})
      group by st.id
    ),
    healed as (
      update statements s
      set adjustments_cents = a.total, total_cents = s.commission_cents + s.retainer_cents + a.total, updated_at = now()
      from a
      where s.id = a.id and s.status in ('open', 'final') and s.adjustments_cents <> a.total
      returning s.id, s.total_cents
    )
    select s.id, s.brand_id, coalesce(h.total_cents, s.total_cents)::text as total
    from statements s left join healed h on h.id = s.id
    where s.id = any(${uuidArray(ids)})
  `)) as unknown as { id: string; brand_id: string; total: string }[];

  const inserted = new Set(written.filter((w) => w.inserted).map((w) => w.id));
  const keyOf = new Map(written.map((w) => [w.id, pairKey({ creatorId: w.creator_id, brandId: w.brand_id })]));
  const entries: AuditEntry[] = [];
  for (const t of totals) {
    const now = toCents(t.total);
    const before = inserted.has(t.id) ? null : (oldTotals.get(keyOf.get(t.id)!) ?? null);
    if (before === null ? now === 0 : before === now) continue;
    entries.push({
      action: 'statement.recompute',
      entityType: 'statement',
      entityId: t.id,
      brandId: t.brand_id,
      before: before === null ? null : { totalCents: before },
      after: { totalCents: now, month: win.month.key, cause: why.cause ?? 'recompute' },
    });
  }
  await auditMany(tx, why.actor ?? null, entries, why.ip);
  return { created: inserted.size, updated: written.length - inserted.size };
}

export interface ComputeOptions extends Scope, RunCause {
  /** "today" for the window (default: today in the money timezone) */
  today?: string;
  settings?: MoneySettings;
  /** run inside the caller's transaction (one batch) instead of the run's own transactions */
  tx?: Tx;
}

export interface ComputeResult {
  month: string;
  status: 'open' | 'final';
  finalThrough: string | null;
  /** statements written (created + updated) */
  statements: number;
  created: number;
  updated: number;
  /** approved, locked and paid statements left as they are */
  skipped: number;
  /** approved statements whose figures no longer match (changedSinceApproval set) */
  changedSinceApproval: number;
  ms: number;
}

/** Recomputes a month's statements (all brands, some brands, or some creator and brand pairs). */
export async function computeMonth(month: string, opts: ComputeOptions = {}): Promise<ComputeResult> {
  const started = Date.now();
  const settings = opts.settings ?? (await getMoneySettings());
  const today = opts.today ?? todayIn(settings.timezone);
  const win = monthWindow(month, today, settings.lockAfterDays);
  if (!win.started) throw new ActionError(monthLabel(win.month.key) + ' hasn’t started yet.');
  const q = opts.tx ?? db();
  const scope: Scope = { brandIds: opts.brandIds, pairs: opts.pairs };

  const existing = await existingStatements(q, win.month.first, scope);
  const toPair = (s: ExistingRow): Pair => ({ creatorId: s.creator_id, brandId: s.brand_id });
  const editable = existing.filter((s) => s.status === 'open' || s.status === 'final');
  const approved = existing.filter((s) => s.status === 'approved');
  const frozen = new Set(
    existing.filter((s) => s.status !== 'open' && s.status !== 'final').map((s) => pairKey(toPair(s))),
  );
  const oldTotals = new Map(editable.map((s) => [pairKey(toPair(s)), toCents(s.total_cents)]));
  // approved statements are worked out too, only to compare
  const figures = await workOutFigures(q, win, settings, scope, [...editable, ...approved].map(toPair));
  // a stable order (creator, then brand), so two runs lock rows in the same order
  const todo = [...figures.values()]
    .filter((f) => !frozen.has(pairKey(f)))
    .sort((a, b) => (a.creatorId < b.creatorId ? -1 : a.creatorId > b.creatorId ? 1 : a.brandId < b.brandId ? -1 : 1));

  const why: RunCause = { actor: opts.actor, cause: opts.cause, ip: opts.ip };
  let created = 0;
  let updated = 0;
  for (let i = 0; i < todo.length; i += CHUNK) {
    const batch = todo.slice(i, i + CHUNK);
    const r = opts.tx
      ? await writeBatch(opts.tx, win, batch, oldTotals, why)
      : await db().transaction((tx) => writeBatch(tx, win, batch, oldTotals, why));
    created += r.created;
    updated += r.updated;
  }
  const flagged = await flagApproved(q, approved, figures);
  return {
    month: win.month.key,
    status: win.status,
    finalThrough: win.finalThrough,
    statements: created + updated,
    created,
    updated,
    skipped: frozen.size + (todo.length - created - updated),
    changedSinceApproval: flagged,
    ms: Date.now() - started,
  };
}

/** Sets changedSinceApproval on approved statements whose sales base, commission or retainer no longer match the
    figures, and clears it on those that match again. Answers how many are flagged after the run. */
async function flagApproved(
  q: Db | Tx,
  approved: ExistingRow[],
  figures: Map<string, StatementFigures>,
): Promise<number> {
  let flagged = 0;
  const flips: { id: string; changed: boolean }[] = [];
  for (const s of approved) {
    const f = figures.get(pairKey({ creatorId: s.creator_id, brandId: s.brand_id }));
    const changed =
      !f ||
      f.salesBaseCents !== toCents(s.sales_base_cents) ||
      f.commissionCents !== toCents(s.commission_cents) ||
      f.retainerCents !== toCents(s.retainer_cents);
    if (changed) flagged++;
    if (changed !== s.changed) flips.push({ id: s.id, changed });
  }
  if (flips.length) {
    await q.execute(sql`
      update statements s
      set changed_since_approval = case when v.changed then coalesce(s.changed_since_approval, now()) end,
        updated_at = now()
      from jsonb_to_recordset(${jsonRows(flips)}) as v(id uuid, changed boolean)
      where s.id = v.id and s.status = 'approved'
    `);
  }
  return flagged;
}
