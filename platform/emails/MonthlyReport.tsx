/* AIC Creator Platform: the monthly email report a brand receives (shown in Send a test). */
import { DaysAgedTd } from '@/components/partials/DaysAged';
import { Money } from '@/components/ui/Money';
import { count, dollars, moneyText } from '@/lib/format';
import { placementName } from '@/lib/placements';
import { ROUTES } from '@/lib/routes';
import type { MonthlyReportData } from '@/lib/types';

/* The figures come from getMonthlyReport (lib/data/reports.ts); the sent email is lib/server/reports/email.ts. */
export function MonthlyReport({ r }: { r: MonthlyReportData }) {
  return (
    <>
      {/* ===== Monthly report email ===== */}
      {/* Rebrand note 5: when deployed, the lockup src must be an absolute URL on AIC's domain (not given yet). */}
      <div className="m-email">
        <p className="m-email__meta">
          <b>{r.brand + ', ' + r.month + ': ' + moneyText(r.final) + ' in final sales from creators'}</b>
          <span>
            {r.allFinal
              ? 'Every sale this month is final.'
              : 'Plus ' + moneyText(r.settling) + ' still settling from clicks since ' + r.settlingFrom + '.'}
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
          <h3 className="m-email__h">{'Your ' + r.month + ' in creator sales'}</h3>
          <p className="m-email__fig a-amount">
            <Money v={r.final} />
          </p>
          <p className="m-email__more">
            {r.allFinal ? (
              'Every sale this month is final.'
            ) : (
              <>
                <span className="a-amount -settling">
                  <Money v={r.settling} />
                </span>
                {' still settling from clicks since ' + r.settlingFrom + '.'}
              </>
            )}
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
                    <small>
                      <span className="a-amount -settling">{'+' + dollars(p.settling)}</span> settling
                    </small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="m-email__sub">Top creators</p>
          <table className="m-email__rows">
            <tbody>
              {r.top.map((c) => (
                <tr key={c.name}>
                  <td>{c.name}</td>
                  <td>
                    <span className="a-amount">
                      <Money v={c.sales} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="m-email__cta">
            <a className="a-button -primary" href={ROUTES.brand}>
              Open your dashboard
            </a>
          </p>
          <div className="m-email__foot">
            <p>Attribution data uses a 14 day window, so sales figures keep updating for two weeks after each click.</p>
            <p>{'You get this every month as part of the ' + r.brand + ' team on AIC.'}</p>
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
