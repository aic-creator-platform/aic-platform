import type { Metadata } from 'next';
import { CsvExport } from '@/components/partials/CsvExport';
import { ReportHistory } from '@/components/partials/ReportHistory';
import { DialogEmailPreview } from '@/components/partials/DialogEmailPreview';
import { DialogOpen, Dialogs } from '@/components/ui/Dialogs';
import { Icon } from '@/components/ui/Icon';
import { getBrand, getReportSchedule, listReportRecipients } from '@/lib/data';
import { ROUTES } from '@/lib/routes';
import { Recipients } from './_components/Recipients';
import { ReportSwitch } from './_components/ReportSwitch';
import { pageBrand } from '../_components/pageBrand';

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBrand(await pageBrand());
  return {
    title: 'Reports, ' + brand.name + ': AIC Creator Platform',
    description: 'Email reports and CSV exports for ' + brand.name + '.',
    robots: { index: false },
  };
}

export default async function Page() {
  const brandId = await pageBrand('/brand/reports');
  const [recipients, schedule] = await Promise.all([listReportRecipients(brandId), getReportSchedule(brandId)]);
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <Dialogs ids={['email-preview']}>
        <div className="t-app t-brandReports">
          <div className="o-appCol">
            <div className="o-pageHead">
              <h1 className="u-title">Reports</h1>
            </div>
            <section className="m-card m-reportCard" aria-labelledby="er-title">
              <div className="m-card__title -row">
                <h2 className="o-settings__title" id="er-title">
                  Email reports
                </h2>
                <DialogOpen dialog="email-preview" className="a-button -secondary">
                  <Icon name="i-mail" />
                  Send a test
                </DialogOpen>
              </div>
              <div className="m-switches">
                <ReportSwitch report="weekly" brandId={brandId} defaultChecked={schedule.weekly}>
                  <span className="a-switch__label">Weekly report</span>
                </ReportSwitch>
                <ReportSwitch report="monthly" brandId={brandId} defaultChecked={schedule.monthly}>
                  <span className="a-switch__label">Monthly report</span>
                </ReportSwitch>
              </div>
              <Recipients data={recipients} brandId={brandId} />
            </section>
            <ReportHistory brandId={brandId} printHref={ROUTES.brandReports + '/print'} />
            <CsvExport brandId={brandId} />
          </div>
          <DialogEmailPreview brandId={brandId} />
        </div>
      </Dialogs>
    </main>
  );
}
