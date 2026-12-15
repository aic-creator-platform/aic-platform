import type { Metadata } from 'next';
import { QuietTable } from '@/components/table/QuietTable';
import { SyncAlerts } from './_components/SyncAlerts';
import { getSyncAlerts, listFailedJobs, listSyncStatus } from '@/lib/data';
import { requireArea } from '@/lib/server/viewer';

export const metadata: Metadata = {
  title: 'Sync monitoring: AIC Creator Platform',
  description: "Every brand's Amazon Ads sync, failures first, and background jobs that failed.",
  robots: { index: false },
};

export default async function Page() {
  await requireArea('admin');
  const [syncStatus, alerts, failedJobs] = await Promise.all([listSyncStatus(), getSyncAlerts(), listFailedJobs()]);
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <div className="t-app t-adminSync">
        <div className="o-appCol">
          <div className="o-pageHead">
            <h1 className="u-title">Sync monitoring</h1>
          </div>
          <p className="o-pageHead__intro">Every brand&apos;s Amazon Ads sync. Failures show first.</p>
          <div className="m-gapS" />
          <QuietTable
            data={syncStatus}
            label="Amazon Ads sync by brand"
            action="Retry now@Status=Failed"
            cols="Brand:lead|Last good sync:meta|Status:pill|Message:text"
          />
          <SyncAlerts enabled={alerts.enabled} recipients={alerts.recipients.join(', ')} />
          {/* emails, Discord notifications, webhooks and syncs that ran out of retries: nothing else shows these */}
          <section className="m-gapS" aria-labelledby="failed-jobs">
            <h2 className="u-h2" id="failed-jobs">
              Background jobs that failed
            </h2>
            {failedJobs.rows.length ? (
              <QuietTable
                data={failedJobs}
                label="Background jobs that failed in the last 14 days"
                cols="Job:lead|Failed:num|Last failed:meta|Last error:text"
              />
            ) : (
              <p className="u-note">None in the last 14 days.</p>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
