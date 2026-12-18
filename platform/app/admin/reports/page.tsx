import type { Metadata } from 'next';
import { CsvExport } from '@/components/partials/CsvExport';
import { ReportHistory } from '@/components/partials/ReportHistory';
import { SendTestReport } from '@/components/partials/SendTestReport';
import { ReportSwitch } from '@/app/brand/reports/_components/ReportSwitch';
import { listReportSettings } from '@/lib/data';
import { ROUTES } from '@/lib/routes';
import { requireArea } from '@/lib/server/viewer';

export const metadata: Metadata = {
  title: 'Reports: AIC Creator Platform',
  description: 'Weekly and monthly email reports for every brand, and CSV exports.',
  robots: { index: false },
};

export default async function Page() {
  await requireArea('admin');
  const reportSettings = await listReportSettings();
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <div className="t-app t-adminReports">
        <div className="o-appCol">
          <div className="o-pageHead">
            <h1 className="u-title">Reports</h1>
          </div>
          <section className="m-card m-reportCard" aria-labelledby="er-title">
            <div className="m-card__title -row">
              <h2 className="o-settings__title" id="er-title">
                Email reports
              </h2>
            </div>
            <p className="o-settings__body">
              Weekly and monthly reports go to each brand&apos;s team by email. Send me a test emails you the
              brand&apos;s latest weekly report; Edit opens the brand&apos;s Reports to preview both and change who gets
              them.
            </p>
            <div className="m-crTable">
              <table className="m-crTable__t">
                <caption className="sr-only">Email reports by brand</caption>
                <thead>
                  <tr>
                    <th scope="col">Brand</th>
                    <th scope="col">Weekly</th>
                    <th scope="col">Monthly</th>
                    <th scope="col">Recipients</th>
                    <th scope="col">
                      <span className="sr-only">Edit</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {reportSettings.map((r) => (
                    <tr key={r.id}>
                      <th scope="row">{r.name}</th>
                      <td>
                        <ReportSwitch report="weekly" defaultChecked={r.weekly} brandId={r.id}>
                          <span className="sr-only">{'Weekly report for ' + r.name}</span>
                        </ReportSwitch>
                      </td>
                      <td>
                        <ReportSwitch report="monthly" defaultChecked={r.monthly} brandId={r.id}>
                          <span className="sr-only">{'Monthly report for ' + r.name}</span>
                        </ReportSwitch>
                      </td>
                      <td>
                        {r.recipients
                          ? r.recipients + (r.recipients === 1 ? ' recipient' : ' recipients')
                          : 'No recipients yet'}
                      </td>
                      <td className="m-crTable__acts">
                        <SendTestReport report="weekly" brandId={r.id} className="a-button -secondary -sm">
                          Send me a test<span className="sr-only">{' of the ' + r.name + ' weekly report'}</span>
                        </SendTestReport>{' '}
                        <a
                          className="a-button -secondary -sm"
                          href={'/view-brand?to=reports&brand=' + encodeURIComponent(r.slug)}
                        >
                          Edit<span className="sr-only">{' ' + r.name + ' recipients'}</span>
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <ReportHistory brandId={'all'} printHref={ROUTES.adminReports + '/print'} />
          <CsvExport admin />
        </div>
      </div>
    </main>
  );
}
