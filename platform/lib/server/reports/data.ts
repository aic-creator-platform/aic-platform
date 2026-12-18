/* AIC Creator Platform: the figures behind the brand reports (the weekly and monthly emails, the printable report and
   its history), straight from the database for one brand id. No viewer checks here: lib/data/reports.ts scopes the
   screens' calls to the viewer, and the report jobs (lib/server/reports/jobs.ts) run for one brand at a time.

   - Sales follow the money settings' base ('promoted': the linked product's sales; 'total': brand halo too), so a
     report agrees with the statements. "Today" is the money timezone's.
   - A day is final once its 14-day window has closed (periods.ts). Unmatched rows (tags made outside AIC) are not
     creator sales and stay out.
   - Commission comes from the statements: a month's own figures, or for a week its share of the month's commission
     by sales (an estimate, labelled as such where it shows). */
import 'server-only';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { brands, statementLines, statements } from '@/db/schema';
import { db } from '../db';
import { getSetting } from '../settings';
import type { MonthlyReportData, PlacementKind, WeeklyReportData } from '@/lib/types';
import {
  addDays,
  dayLabel,
  daysPhrase,
  lastFinalDay,
  monthName,
  monthPeriod,
  monthlyPeriod,
  todayIn,
  weeklyPeriod,
  type Period,
} from './periods';

import { PLACEMENT_ORDER, placementName } from '@/lib/placements';
export { PLACEMENT_ORDER };

export interface ReportClock {
  /** YYYY-MM-DD in the money timezone */
  today: string;
  /** the last day whose window has closed */
  lastFinal: string;
  base: 'promoted' | 'total';
}

export async function reportClock(opts: { today?: string; now?: Date } = {}): Promise<ReportClock> {
  const money = await getSetting('money');
  const today = opts.today ?? todayIn(money.timezone, opts.now);
  return { today, lastFinal: lastFinalDay(today), base: money.base };
}

const dollars = (cents: number) => Math.round(cents) / 100;
const num = (v: unknown) => Number(v ?? 0) || 0;

function salesCol(base: ReportClock['base']): SQL {
  return base === 'total' ? sql`m.total_sales_cents` : sql`m.sales_cents`;
}

export async function brandRow(brandId: string) {
  const [b] = await db()
    .select({ id: brands.id, slug: brands.slug, name: brands.name, archivedAt: brands.archivedAt })
    .from(brands)
    .where(eq(brands.id, brandId))
    .limit(1);
  return b ?? null;
}

/** sales and clicks per day for one brand, from..to inclusive */
async function dailyTotals(brandId: string, from: string, to: string, base: ReportClock['base']) {
  if (to < from) return new Map<string, { clicks: number; sales: number }>();
  const rows = (await db().execute(sql`
    select m.day::text as day, coalesce(sum(m.clicks), 0)::bigint as clicks, coalesce(sum(${salesCol(base)}), 0)::bigint as sales
    from all_daily_metrics m
    where m.brand_id = ${brandId} and m.day between ${from}::date and ${to}::date
    group by m.day`)) as unknown as { day: string; clicks: string; sales: string }[];
  return new Map(rows.map((r) => [r.day, { clicks: num(r.clicks), sales: num(r.sales) }]));
}

/** Per placement: clicks, final and settling sales (cents). Ends with a row with no placement when Amazon reports
    figures it hasn't put on one link (links under 10 clicks), so the rows always add up to the brand's total. */
async function placementTotals(brandId: string, from: string, to: string, clock: ReportClock) {
  const rows = (await db().execute(sql`
    select m.placement::text as placement, coalesce(sum(m.clicks), 0)::bigint as clicks,
      coalesce(sum(case when m.day <= ${clock.lastFinal}::date then ${salesCol(clock.base)} else 0 end), 0)::bigint as final,
      coalesce(sum(case when m.day > ${clock.lastFinal}::date then ${salesCol(clock.base)} else 0 end), 0)::bigint as settling
    from all_daily_metrics m
    where m.brand_id = ${brandId} and m.day between ${from}::date and ${to}::date and m.day < ${clock.today}::date
    group by m.placement`)) as unknown as {
    placement: PlacementKind | null;
    clicks: string;
    final: string;
    settling: string;
  }[];
  const row = (p: PlacementKind | null) => {
    const r = rows.find((x) => x.placement === p);
    return { placement: p, clicks: num(r?.clicks), final: num(r?.final), settling: num(r?.settling) };
  };
  const hidden = row(null);
  return [...PLACEMENT_ORDER.map((p) => row(p)), ...(hidden.clicks || hidden.final || hidden.settling ? [hidden] : [])];
}

/** creators by sales over the days (cents), highest first */
async function creatorTotals(brandId: string, from: string, to: string, clock: ReportClock, limit?: number) {
  const rows = (await db().execute(sql`
    select c.id, c.name, coalesce(sum(m.clicks), 0)::bigint as clicks, coalesce(sum(${salesCol(clock.base)}), 0)::bigint as sales
    from all_daily_metrics m join creators c on c.id = m.creator_id
    where m.brand_id = ${brandId} and m.day between ${from}::date and ${to}::date and m.day < ${clock.today}::date
    group by c.id, c.name
    having coalesce(sum(m.clicks), 0) > 0 or coalesce(sum(${salesCol(clock.base)}), 0) <> 0
    order by sales desc, c.name asc
    ${limit ? sql`limit ${limit}` : sql``}`)) as unknown as {
    id: string;
    name: string;
    clicks: string;
    sales: string;
  }[];
  return rows.map((r) => ({ id: r.id, name: r.name, clicks: num(r.clicks), sales: num(r.sales) }));
}

function sumDays(days: Map<string, { sales: number }>, from: string, to: string): number {
  let total = 0;
  for (const [day, v] of days) if (day >= from && day <= to) total += v.sales;
  return total;
}

function dayList(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The weekly email's figures: the latest full week that is all final (or the given one), what has turned final
    since, what is still settling, the week's placements and its top creator. */
export async function weeklyReportData(
  brandId: string,
  clock: ReportClock,
  period?: Period,
): Promise<WeeklyReportData> {
  const brand = await brandRow(brandId);
  if (!brand) throw new Error('brand not found');
  const p = period ?? weeklyPeriod(clock.today);
  const yesterday = addDays(clock.today, -1);
  const days = await dailyTotals(brandId, p.from, yesterday, clock.base);
  const finalTo = p.to <= clock.lastFinal ? p.to : clock.lastFinal;
  const sinceFrom = addDays(p.to, 1);
  const sinceDays = sinceFrom <= clock.lastFinal ? dayList(sinceFrom, clock.lastFinal) : [];
  const settlingFrom = addDays(clock.lastFinal, 1);
  const settlingTo = yesterday < settlingFrom ? settlingFrom : yesterday;
  const places = await placementTotals(brandId, p.from, p.to, clock);
  const [top] = await creatorTotals(brandId, p.from, p.to, clock, 1);
  return {
    brand: brand.name,
    week: { from: dayLabel(p.from), to: dayLabel(p.to) },
    final: dollars(sumDays(days, p.from, finalTo)),
    sinceFinal: dollars(sinceDays.length ? sumDays(days, sinceFrom, clock.lastFinal) : 0),
    sinceDays: sinceDays.map(dayLabel),
    settling: dollars(sumDays(days, settlingFrom < p.from ? p.from : settlingFrom, yesterday)),
    settlingDays: { from: dayLabel(settlingFrom), to: dayLabel(settlingTo) },
    places: places.map((x) => ({ placement: x.placement, clicks: x.clicks, sales: dollars(x.final + x.settling) })),
    top: top ? { name: top.name, sales: dollars(top.sales) } : { name: '', sales: 0 },
  };
}

/** The monthly email's figures: the last full month (or the given one), final and still settling, placements and
    the top three creators by the month's sales. */
export async function monthlyReportData(
  brandId: string,
  clock: ReportClock,
  period?: Period,
): Promise<MonthlyReportData> {
  const brand = await brandRow(brandId);
  if (!brand) throw new Error('brand not found');
  const p = period ?? monthlyPeriod(clock.today);
  const places = await placementTotals(brandId, p.from, p.to, clock);
  const top = await creatorTotals(brandId, p.from, p.to, clock, 3);
  const settlingFrom = clock.lastFinal < p.from ? p.from : addDays(clock.lastFinal, 1);
  return {
    brand: brand.name,
    month: monthName(p.key),
    final: dollars(places.reduce((a, x) => a + x.final, 0)),
    settling: dollars(places.reduce((a, x) => a + x.settling, 0)),
    settlingFrom: dayLabel(settlingFrom),
    allFinal: p.to <= clock.lastFinal,
    places: places.map((x) => ({
      placement: x.placement,
      clicks: x.clicks,
      sales: dollars(x.final),
      settling: dollars(x.settling),
    })),
    top: top.map((c) => ({ name: c.name, sales: dollars(c.sales) })),
  };
}

export type StatementState = 'Settling' | 'Final' | 'Approved' | 'Locked' | 'Paid';
const STATE: Record<string, StatementState> = {
  open: 'Settling',
  final: 'Final',
  approved: 'Approved',
  locked: 'Locked',
  paid: 'Paid',
};

/** The printable report's figures (lib/data/reports.ts BrandReport, without the brand's display fields). */
export async function brandReportData(brandId: string, p: Period, clock: ReportClock, now = new Date()) {
  const yesterday = addDays(clock.today, -1);
  const days = await dailyTotals(brandId, p.from, p.to < yesterday ? p.to : yesterday, clock.base);
  const series = dayList(p.from, p.to).map((d) => {
    const v = days.get(d);
    const sales = v && d < clock.today ? v.sales : 0;
    const final = d <= clock.lastFinal;
    return { label: dayLabel(d), final: final ? dollars(sales) : 0, settling: final ? 0 : dollars(sales) };
  });
  let clicks = 0;
  for (const v of days.values()) clicks += v.clicks;
  const salesFinal = series.reduce((a, s) => a + Math.round(s.final * 100), 0);
  const salesSettling = series.reduce((a, s) => a + Math.round(s.settling * 100), 0);

  /* the statement month: the month itself, or the month holding the week's Thursday */
  const sMonth = p.kind === 'Monthly' ? p.key : addDays(p.from, 3).slice(0, 7);
  const month = monthPeriod(sMonth);
  const stmts = await db()
    .select({
      id: statements.id,
      creatorId: statements.creatorId,
      status: statements.status,
      commission: statements.commissionCents,
      total: statements.totalCents,
    })
    .from(statements)
    .where(and(eq(statements.brandId, brandId), eq(statements.month, month.from)))
    .orderBy(asc(statements.creatorId));
  const lines = stmts.length
    ? await db()
        .select({ placement: statementLines.placement, amount: statementLines.amountCents })
        .from(statementLines)
        .where(
          inArray(
            statementLines.statementId,
            stmts.map((s) => s.id),
          ),
        )
    : [];
  const monthCommission = stmts.reduce((a, s) => a + num(s.commission), 0);

  const weekly = p.kind === 'Weekly';
  const places = await placementTotals(brandId, p.from, p.to, clock);
  const creatorsAll = await creatorTotals(brandId, p.from, p.to, clock);
  // for a week, each figure's share of the month's commission by sales
  const monthPlaces = weekly ? await placementTotals(brandId, month.from, month.to, clock) : places;
  const monthCreators = weekly ? await creatorTotals(brandId, month.from, month.to, clock) : creatorsAll;
  const share = (part: number, whole: number) => (whole > 0 ? Math.min(1, part / whole) : 0);
  const periodSales = salesFinal + salesSettling;
  // the month's sales from the same daily totals as the period's (they include Amazon's campaign and creator totals
  // beyond the links, which belong to no placement)
  const monthDays = weekly
    ? await dailyTotals(brandId, month.from, month.to < yesterday ? month.to : yesterday, clock.base)
    : days;
  const monthSales = weekly ? [...monthDays.values()].reduce((a, x) => a + x.sales, 0) : periodSales;
  const commission = weekly ? monthCommission * share(periodSales, monthSales) : monthCommission;

  const byCreator = new Map(stmts.map((s) => [s.creatorId, num(s.commission)]));
  const creators = creatorsAll.slice(0, 5).map((c) => {
    const full = byCreator.get(c.id) ?? 0;
    const monthC = monthCreators.find((x) => x.id === c.id)?.sales ?? 0;
    return {
      name: c.name,
      clicks: c.clicks,
      sales: dollars(c.sales),
      commission: dollars(weekly ? full * share(c.sales, monthC) : full),
    };
  });
  const placeCommission = (pl: PlacementKind | null) =>
    lines.filter((l) => l.placement === pl).reduce((a, l) => a + num(l.amount), 0);
  const placeRows = places.map((x) => {
    const full = placeCommission(x.placement);
    const inMonth = monthPlaces.find((y) => y.placement === x.placement);
    const monthP = inMonth ? inMonth.final + inMonth.settling : 0;
    return {
      placement: x.placement,
      name: placementName(x.placement),
      clicks: x.clicks,
      sales: dollars(x.final),
      settling: dollars(x.settling),
      commission: dollars(weekly ? full * share(x.final + x.settling, monthP) : full),
    };
  });

  const states: StatementState[] = ['Settling', 'Final', 'Approved', 'Locked', 'Paid'];
  const stateRows = states
    .map((status) => {
      const of = stmts.filter((s) => STATE[s.status] === status);
      return { status, count: of.length, total: dollars(of.reduce((a, s) => a + num(s.total), 0)) };
    })
    .filter((r) => r.count > 0);

  const statusNote =
    p.to <= clock.lastFinal
      ? 'Final. Every sale in this period has settled.'
      : p.from > clock.lastFinal
        ? p.to >= clock.today
          ? 'In progress: figures through ' + dayLabel(yesterday) + ', all still settling.'
          : 'Every sale in this period is still settling; each day turns final 14 days after it.'
        : 'Final through ' +
          dayLabel(clock.lastFinal) +
          '; sales from ' +
          dayLabel(addDays(clock.lastFinal, 1)) +
          ' are still settling.';

  return {
    period: p.key,
    kind: p.kind,
    label: p.label,
    statusNote,
    kpis: {
      salesFinal: dollars(salesFinal),
      salesSettling: dollars(salesSettling),
      clicks,
      commission: dollars(commission),
      activeCreators: creatorsAll.length,
    },
    series,
    creators,
    places: placeRows,
    statements: {
      month: month.label,
      rows: stateRows,
      count: stmts.length,
      total: dollars(stmts.reduce((a, s) => a + num(s.total), 0)),
    },
    generated: generatedLabel(now),
  };
}

/** "Dec 7, 2026, 8:00 am" (UTC) */
export function generatedLabel(at: Date): string {
  const day = at.toISOString().slice(0, 10);
  const h = at.getUTCHours();
  const m = String(at.getUTCMinutes()).padStart(2, '0');
  return dayLabel(day) + ', ' + day.slice(0, 4) + ', ' + (h % 12 || 12) + ':' + m + (h < 12 ? ' am' : ' pm');
}

/** A brand's report recipients, oldest first, with the person's name when the address has an account. */
export async function recipientsOf(brandId: string): Promise<{ email: string; name: string | null }[]> {
  const rows = (await db().execute(sql`
    select r.email, u.name from report_recipients r left join users u on u.email = lower(r.email)
    where r.brand_id = ${brandId} order by r.created_at asc, r.email asc`)) as unknown as {
    email: string;
    name: string | null;
  }[];
  return rows.map((r) => ({ email: r.email, name: r.name }));
}

export { daysPhrase };
