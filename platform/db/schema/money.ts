/* AIC Creator Platform: commission rules, monthly statements, adjustments and payouts.
   A locked or paid statement can't change: the database refuses it (db/sql/statement-lock.sql), not only the code. */
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { brands, campaigns, creators, payoutMethodEnum, placementEnum, rateColumns, ratesInRangeSql } from './core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** Commission rates and retainer, from a date on. Scopes, most specific first: a creator's rates for one campaign
    (brand + campaign + creator: what an invite offers, and what the rules screen edits), a creator's
    rates for the whole brand (brand + creator), a campaign's default (brand + campaign), the brand's default (brand
    only), the platform default (none). The rule in force on a day is the most specific scope with a rule whose
    effectiveFrom is on or before it; older rows are the history. Retainers come only from creator rules, and
    are paid only for months the creator is active on one of the brand's campaigns. */
export const commissionRules = pgTable(
  'commission_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    brandId: uuid('brand_id').references(() => brands.id, { onDelete: 'cascade' }),
    campaignId: uuid('campaign_id').references(() => campaigns.id, { onDelete: 'cascade' }),
    creatorId: uuid('creator_id').references(() => creators.id, { onDelete: 'cascade' }),
    effectiveFrom: date('effective_from').notNull(),
    ...rateColumns(),
    retainerCents: integer('retainer_cents').notNull().default(0),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('commission_rules_scope_uq').on(t.brandId, t.campaignId, t.creatorId, t.effectiveFrom).nullsNotDistinct(),
    index('commission_rules_campaign_idx').on(t.campaignId),
    index('commission_rules_creator_idx').on(t.creatorId, t.brandId),
    check('commission_rules_rates_range', ratesInRangeSql),
    check('commission_rules_retainer', sql`retainer_cents >= 0`),
    check('commission_rules_scope', sql`creator_id is null or brand_id is not null`),
    check('commission_rules_campaign_scope', sql`campaign_id is null or brand_id is not null`),
  ],
);

/** open: the month is running or days are still settling. final: every day is final, ready for review.
    approved, locked (frozen), paid (frozen, with the payout recorded). */
export const statementStatusEnum = pgEnum('statement_status', ['open', 'final', 'approved', 'locked', 'paid']);

export const payoutBatches = pgTable(
  'payout_batches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    month: date('month').notNull(),
    method: payoutMethodEnum('method').notNull(),
    reference: text('reference').notNull(),
    paidOn: date('paid_on').notNull(),
    totalCents: bigint('total_cents', { mode: 'number' }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [unique('payout_batches_uq').on(t.month, t.method, t.reference)],
);

/** One creator's earnings from one brand for one month. */
export const statements = pgTable(
  'statements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    creatorId: uuid('creator_id')
      .notNull()
      .references(() => creators.id, { onDelete: 'restrict' }),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => brands.id, { onDelete: 'restrict' }),
    /** the first day of the month */
    month: date('month').notNull(),
    status: statementStatusEnum('status').notNull().default('open'),
    salesBaseCents: bigint('sales_base_cents', { mode: 'number' }).notNull().default(0),
    settlingSalesCents: bigint('settling_sales_cents', { mode: 'number' }).notNull().default(0),
    commissionCents: bigint('commission_cents', { mode: 'number' }).notNull().default(0),
    retainerCents: bigint('retainer_cents', { mode: 'number' }).notNull().default(0),
    adjustmentsCents: bigint('adjustments_cents', { mode: 'number' }).notNull().default(0),
    totalCents: bigint('total_cents', { mode: 'number' }).notNull().default(0),
    /** the last day whose 14-day window had closed when the figures were worked out */
    finalThrough: date('final_through'),
    computedAt: ts('computed_at'),
    /** set when a recompute finds different figures for an approved statement (Amazon restated its sales) */
    changedSinceApproval: ts('changed_since_approval'),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: ts('approved_at'),
    lockedBy: uuid('locked_by').references(() => users.id, { onDelete: 'set null' }),
    lockedAt: ts('locked_at'),
    paidOn: date('paid_on'),
    payoutMethod: payoutMethodEnum('payout_method'),
    payoutRef: text('payout_ref'),
    payoutBatchId: uuid('payout_batch_id').references(() => payoutBatches.id, { onDelete: 'restrict' }),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique('statements_creator_brand_month_uq').on(t.creatorId, t.brandId, t.month),
    index('statements_month_status_idx').on(t.month, t.status),
    index('statements_brand_idx').on(t.brandId, t.month),
    index('statements_payout_batch_idx').on(t.payoutBatchId),
    check('statements_month_first', sql`extract(day from month) = 1`),
    check('statements_total', sql`total_cents = commission_cents + retainer_cents + adjustments_cents`),
    check('statements_paid_fields', sql`status <> 'paid' or (paid_on is not null and payout_method is not null)`),
    check(
      'statements_locked_fields',
      sql`status not in ('locked', 'paid') or (locked_at is not null and approved_at is not null)`,
    ),
  ],
);

/** The commission per placement on a statement: rate times the month's sales through that placement. The line with no
    placement holds sales on links Amazon hides until they have 10 clicks (lib/server/money/hidden.ts). */
export const statementLines = pgTable(
  'statement_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    statementId: uuid('statement_id')
      .notNull()
      .references(() => statements.id, { onDelete: 'cascade' }),
    placement: placementEnum('placement'),
    rateBps: integer('rate_bps').notNull(),
    baseCents: bigint('base_cents', { mode: 'number' }).notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  },
  (t) => [unique('statement_lines_uq').on(t.statementId, t.placement, t.rateBps).nullsNotDistinct()],
);

export const adjustmentKindEnum = pgEnum('adjustment_kind', ['refund', 'adjustment']);

/** Refunds and manual adjustments an admin adds to an open, final or approved statement (amount is signed). */
export const adjustments = pgTable(
  'adjustments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    statementId: uuid('statement_id')
      .notNull()
      .references(() => statements.id, { onDelete: 'restrict' }),
    kind: adjustmentKindEnum('kind').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    note: text('note').notNull(),
    /** the form's one-time id: a double submit returns the first adjustment instead of adding a second */
    requestId: uuid('request_id').unique(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('adjustments_statement_idx').on(t.statementId),
    check('adjustments_nonzero', sql`amount_cents <> 0`),
    check('adjustments_refund_negative', sql`kind <> 'refund' or amount_cents < 0`),
  ],
);
