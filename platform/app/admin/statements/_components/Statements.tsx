'use client';
/* AIC Creator Platform: statements and payouts, month by month. The month select switches the table, its status
   chips and the pager (?month= opens on one); picked rows can be approved, approved ones locked once their month is
   ready, and locked ones marked paid, from the bulk bar. Each goes through its server action (lib/actions/money.ts),
   the toast says what changed or why not, and the page reloads its figures. */
import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import {
  BulkCount,
  ClearSelection,
  TableActive,
  TableChip,
  TableSelect,
  useTableBox,
} from '@/components/table/TableBox';
import { useToast } from '@/components/providers/ToastProvider';
import { PayDialog, usePay } from './Payouts';
import { send } from '@/lib/actions';
import { approveStatements, lockStatements } from '@/lib/actions/forms';
import { useSearchParam } from '@/lib/hooks/useUrl';
import type { StatementStatus } from '@/lib/types';
import { Dropdown } from '@/components/ui/Dropdown';

export const STATUSES: StatementStatus[] = ['Settling', 'Final', 'Approved', 'Locked', 'Paid'];

type Month = { month: string; label: string; lockReady?: boolean; lockAfter?: string };
type Table = { month: string; pager: string; node: ReactNode };

export function Statements({
  months,
  current,
  lockAfter,
  chips,
  tables,
  brands,
}: {
  months: Month[];
  current: string;
  /** the month still settling, if any */
  settling: string;
  lockAfter: string;
  chips: { month: string; counts: Record<StatementStatus, number> }[];
  tables: Table[];
  brands: string[];
}) {
  const box = useTableBox()!;
  const param = useSearchParam('month');
  const [picked, setPicked] = useState<string | null>(null);
  const month = picked ?? (param && months.some((m) => m.month === param) ? param : current);
  const shown = tables.find((t) => t.month === month);
  const mine = [...box.selected].filter((k) => k.startsWith(month + ':'));

  const toast = useToast();
  const router = useRouter();
  const pay = usePay();
  const [paying, setPaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const idOf = (k: string) => box.rowOf(k)?.Id ?? '';
  /* only locked statements can be paid */
  const payable = mine.filter((k) => box.statusOf(k) === 'Locked');
  const payTotal = payable.reduce((a, k) => a + Number((box.rowOf(k)?.Total ?? '0').replace(/[^\d.]/g, '')), 0);
  const info = months.find((m) => m.month === month);
  const lockReady = !!info?.lockReady;

  /* Approve, or Lock: the server checks each statement and changes all or none, saying why when it refuses */
  async function bulk(kind: 'approve' | 'lock') {
    const ids = mine.map(idOf).filter(Boolean);
    if (!ids.length || busy) return;
    setBusy(true);
    const answer = await send(kind === 'approve' ? approveStatements : lockStatements, { ids });
    setBusy(false);
    toast(answer.ok ? answer.message : answer.error);
    if (!answer.ok) return;
    box.setSelected(mine, false);
    router.refresh();
  }

  return (
    <>
      <div className="m-toolbar -flush">
        <Dropdown
          className="-pill"
          label="Month"
          value={month}
          onChange={setPicked}
          options={months.map((m) => ({ value: m.month, label: m.label }))}
        />
        <TableSelect name="brand" label="Brand">
          <option value="">All brands</option>
          {brands.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </TableSelect>
        {chips.map(({ month: m, counts }) => (
          <div className="m-chips" role="group" aria-label="Status" data-month-chips={m} hidden={m !== month} key={m}>
            {STATUSES.map((st) => (
              <TableChip key={st} value={st}>
                {st}
                <span className="a-chip__count">{counts[st]}</span>
              </TableChip>
            ))}
          </div>
        ))}
      </div>
      {tables.map((t) => (
        <div data-month-table={t.month} hidden={t.month !== month} key={t.month}>
          <TableActive value={t.month === month}>{t.node}</TableActive>
        </div>
      ))}
      <p className="m-table__empty" hidden={!!shown}>
        Nothing matches these filters.
      </p>
      <div className="m-notes2">
        <p className="u-note">
          Amazon Attribution reports purchases and sales but not returns, so record refunds here as adjustments. They
          show clearly on the creator&apos;s statement.
        </p>
        <p className="u-note">
          Attribution data uses a 14 day window, so sales figures keep updating for two weeks after each click.
        </p>
      </div>
      <div className="m-bulk" hidden={mine.length === 0} role="region" aria-label="Selected statements">
        <BulkCount count={mine.length} />
        <button className="a-button -onDark -sm" type="button" disabled={busy} onClick={() => bulk('approve')}>
          Approve selected
        </button>
        <button
          className="a-button -secondary -sm"
          type="button"
          disabled={busy || !lockReady}
          onClick={() => bulk('lock')}
        >
          Lock selected
        </button>
        <button
          className="a-button -secondary -sm"
          type="button"
          disabled={payable.length === 0}
          onClick={() => setPaying(true)}
        >
          Mark as paid
        </button>
        <span className="m-bulk__note" hidden={lockReady}>
          {'Ready to lock after ' + (info?.lockAfter ?? lockAfter)}
        </span>
        <ClearSelection />
      </div>
      <PayDialog
        open={paying}
        onClose={() => setPaying(false)}
        count={payable.length}
        total={payTotal}
        onPaid={async (f) => {
          if (await pay(payable.map(idOf).filter(Boolean), f)) {
            box.setSelected(payable, false);
            setPaying(false);
          }
        }}
      />
    </>
  );
}
