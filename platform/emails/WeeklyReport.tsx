/* AIC Creator Platform: the weekly email report a brand receives (shown in Send a test). */
import { DaysAgedTd } from '@/components/partials/DaysAged';
import { Money } from '@/components/ui/Money';
import { count, moneyText } from '@/lib/format';
import { placementName } from '@/lib/placements';
import { ROUTES } from '@/lib/routes';
import type { WeeklyReportData } from '@/lib/types';

/* The figures come from getWeeklyReport (lib/data/reports.ts); the sent email is lib/server/reports/email.ts. */
export function WeeklyReport({ r }: { r: WeeklyReportData }) {
  const week = r.week.from + ' to ' + r.week.to;
  // the days turned final since the week: one, two, or a run (none when the report goes out on its Monday)
  const d = r.sinceDays;
  const since = d.length > 2 ? d[0] + ' to ' + d[d.length - 1] : d.join(' and ');
  return (
    <>
      {/* ===== Weekly report email (600px single column, figure and window bar as an image-free table) ===== */}
      {/* Rebrand note 5: when deployed, the lockup src must be an absolute URL on AIC's domain (not given yet). */}
      <div className="m-email">
        <p className="m-email__meta">
          <b>{r.brand + ', ' + week + ': ' + moneyText(r.final) + ' in final sales from creators'}</b>
          <span>
            {'Plus ' + moneyText(r.settling) + ' still settling from clicks since ' + r.settlingDays.from + '.'}
          </span>
        </p>
        <div className="m-email__body">
          <p className="m-email__brand u-onNavy">
            <picture>
              <source type="image/webp" srcSet="/brand/aic-lockup-320.webp" />
              <img
                className="m-email__lockup"
                src="/brand/aic-lockup-600.png"
                width="600"
                height="523"
                alt="AI Creator Accelerator"
              />
            </picture>
          </p>
          <h3 className="m-email__h">{week + ' is final'}</h3>
          <p className="m-email__label">{'Final sales from creators, ' + week}</p>
          <p className="m-email__fig a-amount">
            <Money v={r.final} />
          </p>
          <p className="m-email__note">The latest full week in which every click&apos;s 14 day window has closed.</p>
          <p className="m-email__more">
            {since && 'Since ' + r.week.to + ': '}
            {since && (
              <span className="a-amount">
                <Money v={r.sinceFinal} />
              </span>
            )}
            {since && ' more is final, from ' + since + ', and '}
            <span className="a-amount -settling">
              <Money v={r.settling} />
            </span>
            {' is still settling from clicks ' + r.settlingDays.from + ' to ' + r.settlingDays.to + '.'}
          </p>
          <table className="m-email__bar" role="presentation">
            <tbody>
              <tr>
                <DaysAgedTd />
              </tr>
            </tbody>
          </table>
          <p className="m-email__sub">By placement</p>
          <table className="m-email__rows">
            <tbody>
              {r.places.map((p) => (
                <tr key={p.placement ?? 'hidden'}>
                  <td>
                    {placementName(p.placement)}
                    <small>{count(p.clicks) + ' clicks'}</small>
                  </td>
                  <td>
                    <span className="a-amount">
                      <Money v={p.sales} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="m-email__sub">Top creator this week</p>
          <p className="m-email__top">
            {r.top.name ? r.top.name + ', ' + moneyText(r.top.sales) : 'No creator sales this week.'}
          </p>
          <p className="m-email__cta">
            <a className="a-button -primary" href={ROUTES.brand}>
              Open your dashboard
            </a>
          </p>
          <div className="m-email__foot">
            <p>Attribution data uses a 14 day window, so sales figures keep updating for two weeks after each click.</p>
            <p>{'You get this every week as part of the ' + r.brand + ' team on AIC.'}</p>
            <p>
              <a href={ROUTES.brandReports}>Change email reports</a>
            </p>
            <p>AIC Creator Platform, from AI Creator Accelerator</p>
          </div>
        </div>
      </div>
    </>
  );
}
