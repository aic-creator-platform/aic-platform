/* AIC Creator Platform: Send a test: the weekly and monthly email reports one brand receives (lib/data), and
   buttons that email each one to the person looking. */
import { MonthlyReport } from '@/emails/MonthlyReport';
import { WeeklyReport } from '@/emails/WeeklyReport';
import { DialogClose, DialogX } from '@/components/ui/Dialog';
import { ModalDialog } from '@/components/ui/Dialogs';
import { Tab, TabPanel, Tabs } from '@/components/ui/Tabs';
import { getMonthlyReport, getWeeklyReport } from '@/lib/data';
import { SendTestReport } from './SendTestReport';

export async function DialogEmailPreview({ brandId }: { brandId: string }) {
  const [weekly, monthly] = await Promise.all([getWeeklyReport(brandId), getMonthlyReport(brandId)]);
  return (
    <ModalDialog className="m-dialog -email" id="email-preview" aria-labelledby="ep-title">
      <div className="m-dialog__head">
        <h2 className="m-dialog__title" id="ep-title">
          Send a test
        </h2>
        <DialogX />
      </div>
      <div className="m-dialog__body">
        <Tabs ids={['t-ew', 't-em']} hash={false}>
          <div className="m-tabs -tight" role="tablist" aria-label="Email reports">
            <Tab id="t-ew" panel="p-ew" className="m-tabs__tab">
              Weekly report
            </Tab>
            <Tab id="t-em" panel="p-em" className="m-tabs__tab">
              Monthly report
            </Tab>
          </div>
          <TabPanel as="div" className="m-tabPanel" id="p-ew" tab="t-ew">
            <WeeklyReport r={weekly} />
          </TabPanel>
          <TabPanel as="div" className="m-tabPanel" id="p-em" tab="t-em">
            <MonthlyReport r={monthly} />
          </TabPanel>
        </Tabs>
      </div>
      <div className="m-dialog__foot">
        <SendTestReport report="weekly">Email me the weekly report</SendTestReport>
        <SendTestReport report="monthly">Email me the monthly report</SendTestReport>
        <DialogClose className="a-button -primary">Close</DialogClose>
      </div>
    </ModalDialog>
  );
}
