/* AIC Creator Platform: the weekly and monthly report emails as sendable HTML and plain text. They follow the
   designed emails (emails/WeeklyReport.tsx and emails/MonthlyReport.tsx) with inline styles and tables only, since
   email clients ignore the app's stylesheet: a 600px column on a light frame, the lockup on the night ground, the big
   final figure, the 14-day window bar, placements and creators as ruled rows, one navy button and a quiet footer.
   Every value is escaped; every link and image is absolute, from APP_URL. */
import 'server-only';
import { moneyText } from '@/lib/format';
import type { MonthlyReportData, WeeklyReportData } from '@/lib/types';
import { escapeHtml, type Email } from '../email';
import { placementName } from '@/lib/placements';
import { daysPhrase } from './periods';

const C = {
  frame: '#f5f6fa',
  surface: '#ffffff',
  night: '#060a1f',
  text: '#0b1233',
  text2: '#383f5e',
  text3: '#596080',
  line: '#e3e6ee',
  lineSoft: '#eceef4',
  deep: '#0e1752',
  link: '#0b63ce',
  settleLine: '#a26e12',
};
const FONT = "'Host Grotesk', Arial, Helvetica, sans-serif";

const e = escapeHtml;
const count = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const wholeDollars = (v: number) => (v < 0 ? '−' : '') + '$' + count(Math.abs(v));
/** a subject line on one line, whatever a brand's name holds */
const oneLine = (s: string) => s.replace(/[\r\n\t]+/g, ' ').trim();

export interface ReportLinks {
  /** the app's origin, no trailing slash */
  appUrl: string;
}

/** $12,848<span>.91</span>, the cents quieter, as the designed figure shows them */
function figure(v: number): string {
  const t = moneyText(v);
  const dot = t.lastIndexOf('.');
  return `${e(t.slice(0, dot))}<span style="color:${C.text3}">${e(t.slice(dot))}</span>`;
}

function settlingAmount(text: string): string {
  return `<span style="color:${C.text3};border-bottom:1px dotted ${C.settleLine}">${e(text)}</span>`;
}

/** the 14-day window bar: 14 cells, oldest first, darker as they settle (lib/tones.ts windowTone) */
function windowBar(): string {
  const cells = Array.from({ length: 14 }, (_v, k) => {
    const age = 14 - k;
    const a = (0.12 + (age - 1) * (0.73 / 13)).toFixed(2);
    return `<td style="height:10px;padding:0;border-radius:2px;background:rgba(11,99,206,${a})"></td>`;
  }).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="3" style="margin-top:14px;border-collapse:separate;border-spacing:3px 0"><tr>${cells}</tr></table>`;
}

function rows(items: { left: string; leftSmall?: string; right: string; rightSmall?: string }[]): string {
  const td = `padding:10px 0;border-top:1px solid ${C.lineSoft};vertical-align:top;font-size:14px;line-height:20px;color:${C.text}`;
  const small = `display:block;color:${C.text3};font-size:12px;line-height:18px`;
  const body = items
    .map(
      (r) =>
        `<tr><td style="${td}">${r.left}${r.leftSmall ? `<span style="${small}">${r.leftSmall}</span>` : ''}</td>` +
        `<td style="${td};text-align:right">${r.right}${r.rightSmall ? `<span style="${small}">${r.rightSmall}</span>` : ''}</td></tr>`,
    )
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:4px;border-collapse:collapse">${body}</table>`;
}

const sub = (t: string) => `<p style="margin:24px 0 0;color:${C.text3};font-size:13px;line-height:20px">${e(t)}</p>`;

function frame(opts: {
  preheader: string;
  heading: string;
  body: string;
  brand: string;
  every: 'week' | 'month';
  links: ReportLinks;
}): string {
  const dashboard = opts.links.appUrl + '/brand';
  const settings = opts.links.appUrl + '/brand/reports';
  const lockup = opts.links.appUrl + '/brand/aic-lockup-600.png';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${e(opts.heading)}</title></head>
<body style="margin:0;padding:0;background:${C.frame};font-family:${FONT};color:${C.text}">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.frame}">${e(opts.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.frame}"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:${C.surface};border-radius:12px;overflow:hidden">
<tr><td align="center" style="padding:16px;background:${C.night}"><img src="${e(lockup)}" width="160" alt="AI Creator Accelerator" style="display:block;width:160px;height:auto;border:0"></td></tr>
<tr><td style="padding:20px 24px 28px">
<h1 style="margin:0;font-size:24px;line-height:30px;font-weight:700;color:${C.text}">${e(opts.heading)}</h1>
${opts.body}
<p style="margin:24px 0 0"><a href="${e(dashboard)}" style="display:inline-block;padding:10px 20px;border-radius:999px;background:${C.deep};color:#ffffff;font-size:14px;font-weight:600;text-decoration:none">Open your dashboard</a></p>
<div style="margin-top:28px;padding-top:16px;border-top:1px solid ${C.lineSoft};color:${C.text3};font-size:12px;line-height:18px">
<p style="margin:0 0 6px">Attribution data uses a 14 day window, so sales figures keep updating for two weeks after each click.</p>
<p style="margin:0 0 6px">You get this every ${opts.every} as part of the ${e(opts.brand)} team on AIC.</p>
<p style="margin:0 0 6px"><a href="${e(settings)}" style="color:${C.link}">Change email reports</a></p>
<p style="margin:0">AIC Creator Platform, from AI Creator Accelerator</p>
</div>
</td></tr></table>
</td></tr></table>
</body></html>`;
}

const p = (style: string, html: string) => `<p style="margin:0;${style}">${html}</p>`;

export function weeklyReportEmail(to: string, r: WeeklyReportData, links: ReportLinks): Email {
  const week = r.week.from + ' to ' + r.week.to;
  const since = r.sinceDays.length ? daysPhrase(r.sinceDays) : '';
  const subject = oneLine(r.brand + ', ' + week + ': ' + moneyText(r.final) + ' in final sales from creators');
  const preheader = 'Plus ' + moneyText(r.settling) + ' still settling from clicks since ' + r.settlingDays.from + '.';
  const moreHtml =
    (since
      ? e('Since ' + r.week.to + ': ') +
        `<span style="color:${C.text}">${e(moneyText(r.sinceFinal))}</span>` +
        e(' more is final, from ' + since + ', and ')
      : '') +
    settlingAmount(moneyText(r.settling)) +
    e(' is still settling from clicks ' + r.settlingDays.from + ' to ' + r.settlingDays.to + '.');
  const body = [
    p(`margin-top:16px;color:${C.text2};font-size:14px;line-height:20px`, e('Final sales from creators, ' + week)),
    p(
      `margin-top:4px;font-size:40px;line-height:48px;font-weight:700;letter-spacing:-0.02em;color:${C.text}`,
      figure(r.final),
    ),
    p(
      `margin-top:4px;color:${C.text3};font-size:13px;line-height:20px`,
      'The latest full week in which every click&#39;s 14 day window has closed.',
    ),
    p(`margin-top:8px;color:${C.text2};font-size:14px;line-height:22px`, moreHtml),
    windowBar(),
    sub('By placement'),
    rows(
      r.places.map((x) => ({
        left: e(placementName(x.placement)),
        leftSmall: e(count(x.clicks) + ' clicks'),
        right: e(moneyText(x.sales)),
      })),
    ),
    sub('Top creator this week'),
    p(
      `margin-top:4px;font-size:15px;line-height:22px;color:${C.text}`,
      e(r.top.name ? r.top.name + ', ' + moneyText(r.top.sales) : 'No creator sales this week.'),
    ),
  ].join('\n');
  const text = [
    r.brand + ', ' + week,
    'Final sales from creators: ' + moneyText(r.final),
    'The latest full week in which every click’s 14 day window has closed.',
    (since ? 'Since ' + r.week.to + ': ' + moneyText(r.sinceFinal) + ' more is final, from ' + since + ', and ' : '') +
      moneyText(r.settling) +
      ' is still settling from clicks ' +
      r.settlingDays.from +
      ' to ' +
      r.settlingDays.to +
      '.',
    'By placement:\n' +
      r.places
        .map((x) => '- ' + placementName(x.placement) + ': ' + moneyText(x.sales) + ' (' + count(x.clicks) + ' clicks)')
        .join('\n'),
    'Top creator this week: ' +
      (r.top.name ? r.top.name + ', ' + moneyText(r.top.sales) : 'no creator sales this week'),
    'Open your dashboard: ' + links.appUrl + '/brand',
    'Attribution data uses a 14 day window, so sales figures keep updating for two weeks after each click.\n' +
      'You get this every week as part of the ' +
      r.brand +
      ' team on AIC. Change email reports: ' +
      links.appUrl +
      '/brand/reports',
  ].join('\n\n');
  return {
    to,
    subject,
    text,
    html: frame({ preheader, heading: week + ' is final', body, brand: r.brand, every: 'week', links }),
  };
}

export function monthlyReportEmail(to: string, r: MonthlyReportData, links: ReportLinks): Email {
  const subject = oneLine(r.brand + ', ' + r.month + ': ' + moneyText(r.final) + ' in final sales from creators');
  const settlingLine = r.allFinal ? '' : ' still settling from clicks since ' + r.settlingFrom + '.';
  const preheader = r.allFinal ? 'Every sale this month is final.' : 'Plus ' + moneyText(r.settling) + settlingLine;
  const body = [
    p(`margin-top:16px;color:${C.text2};font-size:14px;line-height:20px`, e('Final sales from creators, ' + r.month)),
    p(
      `margin-top:4px;font-size:40px;line-height:48px;font-weight:700;letter-spacing:-0.02em;color:${C.text}`,
      figure(r.final),
    ),
    p(
      `margin-top:8px;color:${C.text2};font-size:14px;line-height:22px`,
      r.allFinal ? e('Every sale this month is final.') : settlingAmount(moneyText(r.settling)) + e(settlingLine),
    ),
    windowBar(),
    sub('By placement'),
    rows(
      r.places.map((x) => ({
        left: e(placementName(x.placement)),
        leftSmall: e(count(x.clicks) + ' clicks'),
        right: e(moneyText(x.sales)),
        rightSmall: x.settling ? settlingAmount('+' + wholeDollars(x.settling)) + ' settling' : undefined,
      })),
    ),
    sub('Top creators'),
    r.top.length
      ? rows(r.top.map((c) => ({ left: e(c.name), right: e(moneyText(c.sales)) })))
      : p(`margin-top:4px;font-size:15px;line-height:22px;color:${C.text}`, 'No creator sales this month.'),
  ].join('\n');
  const text = [
    r.brand + ', ' + r.month,
    'Final sales from creators: ' + moneyText(r.final),
    r.allFinal ? 'Every sale this month is final.' : moneyText(r.settling) + settlingLine,
    'By placement:\n' +
      r.places
        .map(
          (x) =>
            '- ' +
            placementName(x.placement) +
            ': ' +
            moneyText(x.sales) +
            (x.settling ? ' plus ' + wholeDollars(x.settling) + ' settling' : '') +
            ' (' +
            count(x.clicks) +
            ' clicks)',
        )
        .join('\n'),
    'Top creators:\n' +
      (r.top.length ? r.top.map((c) => '- ' + c.name + ': ' + moneyText(c.sales)).join('\n') : '- none this month'),
    'Open your dashboard: ' + links.appUrl + '/brand',
    'Attribution data uses a 14 day window, so sales figures keep updating for two weeks after each click.\n' +
      'You get this every month as part of the ' +
      r.brand +
      ' team on AIC. Change email reports: ' +
      links.appUrl +
      '/brand/reports',
  ].join('\n\n');
  return {
    to,
    subject,
    text,
    html: frame({
      preheader,
      heading: 'Your ' + r.month + ' in creator sales',
      body,
      brand: r.brand,
      every: 'month',
      links,
    }),
  };
}
