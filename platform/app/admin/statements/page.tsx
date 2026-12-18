import type { Metadata } from 'next';
import { QuietTable } from '@/components/table/QuietTable';
import { adminStatementSheet } from '@/components/table/sheets';
import { OutsideTableBox, TableActive, TableBox } from '@/components/table/TableBox';
import { DialogX } from '@/components/ui/Dialog';
import { DialogOpen, Dialogs, ModalDialog } from '@/components/ui/Dialogs';
import { Icon } from '@/components/ui/Icon';
import { Tab, TabPanel, Tabs } from '@/components/ui/Tabs';
import { FinanceExport } from './_components/FinanceExport';
import { PayoutBatches, PayoutsProvider, Reconciliation } from './_components/Payouts';
import { Recompute } from './_components/Recompute';
import { STATUSES, Statements } from './_components/Statements';
import { getStatementMonths, listBrands, listPayoutBatches, listReconMonths, listStatements } from '@/lib/data';
import { monthName, pageLabel } from '@/lib/format';
import { ROUTES } from '@/lib/routes';
import { options } from '@/lib/tables';
import { requireArea } from '@/lib/server/viewer';
import { Dropdown } from '@/components/ui/Dropdown';

export const metadata: Metadata = {
  title: 'Statements and payouts: AIC Creator Platform',
  description: 'Monthly creator statements: approve, lock, reconcile and export for finance.',
  robots: { index: false },
};

export default async function Page() {
  await requireArea('admin');
  const [sm, brands, recon, batches] = await Promise.all([
    getStatementMonths(),
    listBrands(),
    listReconMonths(),
    listPayoutBatches(),
  ]);
  const settling = sm.months.find((x) => x.settling)?.month ?? '';
  const tablesData = await Promise.all(
    sm.months.map(async (m) => ({
      m,
      data: await listStatements(m.month),
      sheet: await adminStatementSheet(monthName(m.month)),
    })),
  );
  const total = (m: { counts?: Record<string, number> }) => Object.values(m.counts ?? {}).reduce((a, b) => a + b, 0);
  const ZERO = { Settling: 0, Final: 0, Approved: 0, Locked: 0, Paid: 0 };
  /* the month the screen opens on first, then the other months with counts */
  const chipMonths = [sm.current, ...sm.months.filter((x) => x.counts && x.month !== sm.current).map((x) => x.month)];
  const byMonth = (m: string) => sm.months.find((x) => x.month === m);
  const cards = 'Creator|Brand|Total|Status';
  /* each creator's name opens their statement for that month */
  const linksFor = (t: { head: string[]; rows: string[][] }) =>
    t.rows
      .map((r) => r[t.head.indexOf('Creator')] + '>' + ROUTES.adminStatements + '/' + r[t.head.indexOf('Id')])
      .reverse()
      .join(';');
  /* the months the daily job works out: last month and this one */
  const now = new Date();
  const thisMonth = now.toISOString().slice(0, 7);
  const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <Dialogs ids={['export-finance']}>
        <PayoutsProvider initial={batches}>
          <TableBox chips={STATUSES}>
            <div className="t-app t-adminStatements">
              <div className="o-appCol">
                <div className="o-pageHead">
                  <h1 className="u-title">Statements and payouts</h1>
                  <div className="o-pageHead__actions">
                    <Recompute months={[lastMonth, thisMonth]} />
                    <DialogOpen dialog="export-finance" className="a-button -ghost">
                      <Icon name="i-download" />
                      Export for finance
                    </DialogOpen>
                  </div>
                </div>
                <Tabs ids={['statements', 'reconciliation', 'payouts']}>
                  <div className="m-tabs" role="tablist" aria-label="Statements and payouts">
                    <Tab id="statements" panel="p-st" className="m-tabs__tab">
                      Statements
                    </Tab>
                    <Tab id="reconciliation" panel="p-re" className="m-tabs__tab">
                      Reconciliation
                    </Tab>
                    <Tab id="payouts" panel="p-po" className="m-tabs__tab">
                      Payouts
                    </Tab>
                  </div>
                  <TabPanel className="m-tabPanel" id="p-st" tab="statements">
                    <Statements
                      months={sm.months.map((x) => ({
                        month: x.month,
                        label: monthName(x.month),
                        lockReady: x.lockReady,
                        lockAfter: x.lockAfter,
                      }))}
                      current={sm.current}
                      settling={settling}
                      lockAfter={sm.lockAfter}
                      brands={options(brands, 'Brand')}
                      chips={chipMonths.map((m) => ({ month: m, counts: byMonth(m)?.counts ?? ZERO }))}
                      tables={tablesData.map(({ m, data, sheet }) => ({
                        month: m.month,
                        pager: pageLabel(total(m)),
                        node: (
                          <QuietTable
                            data={data}
                            tableKey={m.month}
                            label={monthName(m.month) + ' statements'}
                            select
                            sheet={sheet}
                            cards={cards}
                            avatar="portrait"
                            filter="Status"
                            settlerow="Status"
                            empty="No statements this month yet."
                            links={linksFor(data)}
                            pageSize={25}
                            cols={
                              m.settling
                                ? 'Creator:person|Brand:text|Commission:settle|Retainer:money|Adjustments:money|Total:settle|Status:pill'
                                : 'Creator:person|Brand:text|Commission:money|Retainer:money|Adjustments:money|Total:money|Status:pill|Paid on:meta|Method:meta|Reference:meta'
                            }
                          />
                        ),
                      }))}
                    />
                  </TabPanel>
                  <TabPanel className="m-tabPanel" id="p-re" tab="reconciliation">
                    <p className="o-pageHead__intro -flush">
                      Check each month&apos;s locked statements against what was paid out. Open a month to see the
                      statements behind its difference.
                    </p>
                    <div className="m-gap" />
                    <TableActive value={false}>
                      <OutsideTableBox>
                        <Reconciliation months={recon} />
                      </OutsideTableBox>
                    </TableActive>
                  </TabPanel>
                  <TabPanel className="m-tabPanel" id="p-po" tab="payouts">
                    <p className="o-pageHead__intro -flush">
                      Each payout batch: the statements paid together, on one date, by one method.
                    </p>
                    <div className="m-gap" />
                    <PayoutBatches />
                  </TabPanel>
                </Tabs>
              </div>
              <ModalDialog className="m-dialog" id="export-finance" aria-labelledby="ef-title">
                <div className="m-dialog__head">
                  <h2 className="m-dialog__title" id="ef-title">
                    Export for finance
                  </h2>
                  <DialogX />
                </div>
                <div className="m-dialog__body">
                  <p>
                    A CSV of approved, locked and paid statements for the month you choose, with each paid
                    statement&apos;s paid date, method and reference.
                  </p>
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="ef-month">
                      Month
                    </label>
                    <Dropdown
                      id="ef-month"
                      name="ef-month"
                      placeholder="No closed months yet"
                      options={sm.months
                        .filter((x) => !x.settling)
                        .map((x) => ({ value: x.month, label: monthName(x.month) }))}
                    />
                  </div>
                </div>
                <div className="m-dialog__foot">
                  <FinanceExport select="ef-month" />
                </div>
              </ModalDialog>
            </div>
          </TableBox>
        </PayoutsProvider>
      </Dialogs>
    </main>
  );
}
