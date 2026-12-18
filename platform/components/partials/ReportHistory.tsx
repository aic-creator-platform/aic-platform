/* download any week or month as a PDF, and the history of report emails with each one's status. */
import { listReportHistory, listReportPeriods, listReportSettings } from '@/lib/data';
import { ReportDownload } from './ReportDownload';

const PILL = { Sent: '-final', Generating: '-settling', Failed: '-fail' } as const;

export async function ReportHistory({ brandId, printHref }: { brandId: string | 'all'; printHref: string }) {
  const admin = brandId === 'all';
  // the brand list is the admin's (report settings are admin-only); a brand page shows its own brand's history
  const [rows, settings] = await Promise.all([listReportHistory(brandId), admin ? listReportSettings() : null]);
  const brands = settings?.map((r) => ({ id: r.slug, name: r.name }));
  const link = (b: string, p: string) => printHref + '?' + (admin ? 'brand=' + b + '&' : '') + 'period=' + p;
  return (
    <section className="m-card m-reportHist" aria-labelledby="rh-title">
      <div className="m-card__title">
        <h2 className="o-settings__title" id="rh-title">
          Report history
        </h2>
      </div>
      <p className="o-settings__body">
        Download any week or month as a PDF. The weekly and monthly emails show the same figures.
      </p>
      <ReportDownload periods={listReportPeriods()} brands={brands} printHref={printHref} />
      <table className={'m-reportHist__table' + (admin ? ' -admin' : '')}>
        <thead>
          <tr>
            {admin && <th scope="col">Brand</th>}
            <th scope="col">Period</th>
            <th scope="col">Generated</th>
            <th scope="col">Sent to</th>
            <th scope="col">Status</th>
            <th scope="col">
              <span className="sr-only">Download</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.brandId + r.period}>
              {admin && (
                <td className="m-reportHist__brand" data-label="Brand">
                  {r.brand}
                </td>
              )}
              <th scope="row" className="m-reportHist__period">
                {r.label}
                <span className="m-reportHist__kind">{r.kind}</span>
              </th>
              <td data-label="Generated">{r.generated}</td>
              <td data-label="Sent to" className="m-reportHist__to">
                <span>
                  {r.sentTo}
                  {r.note && <span className="m-reportHist__note">{r.note}</span>}
                </span>
              </td>
              <td data-label="Status">
                <span className={'a-status ' + PILL[r.status]}>{r.status}</span>
              </td>
              <td className="m-reportHist__dl">
                <a href={link(r.brandId, r.period)} target="_blank" rel="noopener" className="a-link">
                  Download PDF
                  <span className="sr-only">
                    , {r.brand} {r.label}
                  </span>
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
