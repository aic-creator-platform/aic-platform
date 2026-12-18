/* AIC Creator Platform: the brand reports for the screens: the weekly and monthly emails (Send a test), who gets them,
   the printable report and the send history. Figures come from the database through lib/server/reports/data.ts.

   Scope: an admin may open any brand; a brand user only their own (a brand they belong to). A brand is named by its
   id or URL slug; with none given, the brand the viewer has open (activeBrandId). */
import 'server-only';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { auditLog, brands } from '@/db/schema';
import { db } from '@/lib/server/db';
import { shortDate } from '@/lib/server/display';
import {
  brandReportData,
  generatedLabel,
  monthlyReportData,
  recipientsOf,
  reportClock,
  weeklyReportData,
  type StatementState,
} from '@/lib/server/reports/data';
import { pendingReportJobs } from '@/lib/server/reports/jobs';
import {
  monthlyPeriod,
  parsePeriod,
  recentPeriods,
  todayIn,
  type Period,
  type ReportKind,
} from '@/lib/server/reports/periods';
import { findBrand } from '@/lib/server/team';
import { ActionError, activeBrandId, assertBrand, requireActor } from '@/lib/server/viewer';
import type { MonthlyReportData, PlacementKind, TableData, WeeklyReportData } from '@/lib/types';

export type { ReportKind, StatementState };

export interface BrandReport {
  brandId: string;
  brand: string;
  /** "2026-11" or "2026-W47" */
  period: string;
  kind: ReportKind;
  /** "November 2026" or "Nov 16 to Nov 22, 2026" */
  label: string;
  statusNote: string;
  kpis: { salesFinal: number; salesSettling: number; clicks: number; commission: number; activeCreators: number };
  /** one bar per day */
  series: { label: string; final: number; settling: number }[];
  creators: { name: string; clicks: number; sales: number; commission: number }[];
  places: {
    placement: PlacementKind | null;
    name: string;
    clicks: number;
    sales: number;
    settling: number;
    commission: number;
  }[];
  statements: {
    month: string;
    rows: { status: StatementState; count: number; total: number }[];
    count: number;
    total: number;
  };
  generated: string;
}

export interface ReportHistoryRow {
  brand: string;
  brandId: string;
  period: string;
  label: string;
  kind: ReportKind;
  generated: string;
  sentTo: string;
  status: 'Sent' | 'Generating' | 'Failed';
  note?: string;
}

export const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** the brand a screen asks about, checked against the viewer (admins any brand, brand users their own) */
async function scopedBrand(ref: string | undefined): Promise<{ id: string; slug: string; name: string }> {
  const v = await requireActor('admin', 'brand');
  const brandRef = ref?.trim() || (await activeBrandId(v));
  const b = brandRef ? await findBrand(brandRef) : null;
  if (!b) throw new ActionError('That brand no longer exists.', 'not-found');
  assertBrand(v, b.id);
  return b;
}

/** The months and weeks a brand can download, newest first: the last 4 full months and the last 8 full weeks. */
export function listReportPeriods(): { value: string; label: string; kind: ReportKind }[] {
  return recentPeriods(todayIn('UTC')).map((p) => ({ value: p.key, label: p.label, kind: p.kind }));
}

/** One brand's report for a month ("2026-11") or an ISO week ("2026-W47"): KPIs, a daily chart, top creators,
    placements and the month's statements by status, for the PDF. A period that can't be read falls back to the last
    full month. */
export async function getBrandReport(brandId: string, period: string): Promise<BrandReport> {
  const b = await scopedBrand(brandId);
  const clock = await reportClock();
  const p: Period = parsePeriod(period ?? '') ?? monthlyPeriod(clock.today);
  const data = await brandReportData(b.id, p, clock);
  return { brandId: b.slug, brand: b.name, ...data };
}

/** Sent, generating and failed report emails, newest first, for one brand or (admins) every brand ('all'). */
export async function listReportHistory(brandId: string | 'all'): Promise<ReportHistoryRow[]> {
  let only: { id: string; slug: string; name: string } | null = null;
  if (brandId === 'all') await requireActor('admin');
  else only = await scopedBrand(brandId);

  const sent = await db()
    .select({ at: auditLog.at, brandId: auditLog.brandId, entityId: auditLog.entityId, after: auditLog.after })
    .from(auditLog)
    .where(and(eq(auditLog.action, 'report.sent'), only ? eq(auditLog.brandId, only.id) : undefined))
    .orderBy(desc(auditLog.at))
    .limit(only ? 60 : 200);
  const pending = await pendingReportJobs(only?.id ?? null);

  const ids = [
    ...new Set([...sent.map((s) => s.brandId), ...pending.map((j) => j.brandId)].filter(Boolean)),
  ] as string[];
  const names = ids.length
    ? await db()
        .select({ id: brands.id, slug: brands.slug, name: brands.name })
        .from(brands)
        .where(inArray(brands.id, ids))
    : [];
  const brandOf = new Map(names.map((n) => [n.id, n]));

  const out: (ReportHistoryRow & { at: number })[] = [];
  const seen = new Set<string>();
  for (const s of sent) {
    const b = s.brandId ? brandOf.get(s.brandId) : undefined;
    const key = (s.entityId ?? '').split(':')[1] ?? '';
    const p = parsePeriod(key);
    if (!b || !p || seen.has(b.id + p.key)) continue;
    seen.add(b.id + p.key);
    const n = Number((s.after as { recipients?: number } | null)?.recipients ?? 0);
    out.push({
      brand: b.name,
      brandId: b.slug,
      period: p.key,
      label: p.label,
      kind: p.kind,
      generated: generatedLabel(s.at),
      sentTo: n === 1 ? '1 recipient' : n + ' recipients',
      status: 'Sent',
      at: s.at.getTime(),
    });
  }
  for (const j of pending) {
    const b = brandOf.get(j.brandId);
    const p = parsePeriod(j.period ?? '');
    if (!b || !p || seen.has(b.id + p.key)) continue;
    seen.add(b.id + p.key);
    const at = new Date(j.createdAt);
    const failed = j.status === 'failed';
    out.push({
      brand: b.name,
      brandId: b.slug,
      period: p.key,
      label: p.label,
      kind: p.kind,
      generated: failed ? generatedLabel(at) : 'Queued ' + shortDate(at),
      sentTo: '',
      status: failed ? 'Failed' : 'Generating',
      note: failed ? 'This report could not be sent after several tries.' : undefined,
      at: at.getTime(),
    });
  }
  return out.sort((a, b) => b.at - a.at || a.brand.localeCompare(b.brand)).map(({ at: _at, ...row }) => row);
}

/** The weekly report email for a brand: the latest full week that is final, as it would be sent today. */
export async function getWeeklyReport(brandId: string): Promise<WeeklyReportData> {
  const b = await scopedBrand(brandId);
  return weeklyReportData(b.id, await reportClock());
}

/** The monthly report email for a brand: the last full month, as it would be sent today. */
export async function getMonthlyReport(brandId: string): Promise<MonthlyReportData> {
  const b = await scopedBrand(brandId);
  return monthlyReportData(b.id, await reportClock());
}

/** Whether the brand's weekly and monthly report emails are on. */
export async function getReportSchedule(brandId: string): Promise<{ weekly: boolean; monthly: boolean }> {
  const b = await scopedBrand(brandId);
  const [row] = await db()
    .select({ weekly: brands.weeklyReport, monthly: brands.monthlyReport })
    .from(brands)
    .where(eq(brands.id, b.id))
    .limit(1);
  return row ?? { weekly: true, monthly: true };
}

/** Who gets the brand's weekly and monthly reports: name (when the address has an account) and email. */
export async function listReportRecipients(brandId: string): Promise<TableData> {
  const b = await scopedBrand(brandId);
  const rows = await recipientsOf(b.id);
  return { head: ['Name', 'Email'], rows: rows.map((r) => [r.name ?? r.email, r.email]) };
}
