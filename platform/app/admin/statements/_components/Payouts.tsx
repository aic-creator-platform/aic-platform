'use client';
/* AIC Creator Platform: the payout workflow. The provider holds the payout batches from the
   server; the Statements tab's bulk "Mark as paid" and the Reconciliation drill-down record a payout through the
   markStatementsPaid action (no money moves: AIC pays outside the platform), then the page reloads its figures.
   The dialog asks for the paid date, the method and a reference. */
import { createContext, useContext, useId, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/providers/ToastProvider';
import { Dialog } from '@/components/ui/Dialog';
import { Icon } from '@/components/ui/Icon';
import { send } from '@/lib/actions';
import { markStatementsPaid } from '@/lib/actions/forms';
import type { PayoutBatch, ReconMonth } from '@/lib/data/admin';
import { monthOnly, moneyText } from '@/lib/format';
import { Dropdown } from '@/components/ui/Dropdown';
import { DatePicker } from '@/components/ui/DatePicker';

export type PaidFields = { date: string; method: 'Bank transfer' | 'PayPal' | 'Wise'; reference: string };

const METHOD_KEY: Record<PaidFields['method'], string> = { 'Bank transfer': 'bank', PayPal: 'paypal', Wise: 'wise' };

type Ctx = { batches: PayoutBatch[] };
const PayoutsContext = createContext<Ctx | null>(null);

export function PayoutsProvider({ initial, children }: { initial: PayoutBatch[]; children: ReactNode }) {
  return <PayoutsContext.Provider value={{ batches: initial }}>{children}</PayoutsContext.Provider>;
}

export function usePayouts(): Ctx {
  const c = useContext(PayoutsContext);
  if (!c) throw new Error('usePayouts outside PayoutsProvider');
  return c;
}

/** record a payout for these statements; true when the server took it (the toast says what it did, or why not) */
export function usePay() {
  const toast = useToast();
  const router = useRouter();
  return async (ids: string[], f: PaidFields): Promise<boolean> => {
    const answer = await send(markStatementsPaid, {
      ids,
      paid_on: f.date,
      method: METHOD_KEY[f.method],
      reference: f.reference,
    });
    toast(answer.ok ? answer.message : answer.error);
    if (answer.ok) router.refresh();
    return answer.ok;
  };
}

/** today as YYYY-MM-DD on this computer */
function todayIso(): string {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/** "AIC-PAY-2612-B": year, month and method */
function defaultRef(date: string, method: PaidFields['method']): string {
  return 'AIC-PAY-' + date.slice(2, 4) + date.slice(5, 7) + '-' + method.charAt(0);
}

/** Mark as paid: the paid date, the method and a reference, for `count` statements totalling `total` */
export function PayDialog({
  open,
  onClose,
  count,
  total,
  onPaid,
}: {
  open: boolean;
  onClose: () => void;
  count: number;
  total: number | null;
  onPaid: (f: PaidFields) => void | Promise<void>;
}) {
  const [date, setDate] = useState('');
  const [method, setMethod] = useState<PaidFields['method']>('Bank transfer');
  const [reference, setReference] = useState('');
  /* today is this computer's day, so the date and reference are filled in as the dialog opens, never while the page
     is built: the server's day is UTC, which isn't the admin's day for part of every day (the page then failed
     hydration, React error 418), and a page left open overnight would offer yesterday */
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      const today = todayIso();
      setDate(today);
      setReference(defaultRef(today, method));
    }
  }
  /* the Statements tab and Reconciliation each hold a PayDialog, so the ids are per dialog */
  const uid = useId();
  return (
    <Dialog className="m-dialog m-payDialog" open={open} onClose={onClose} aria-labelledby={uid + '-title'}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!reference.trim() || !date) return;
          onPaid({ date, method, reference: reference.trim() });
        }}
      >
        <div className="m-dialog__head">
          <h2 className="m-dialog__title" id={uid + '-title'}>
            {'Mark ' + count + (count === 1 ? ' statement' : ' statements') + ' as paid'}
          </h2>
          <button className="a-iconButton" type="button" aria-label="Close" onClick={onClose}>
            <Icon name="i-x" />
          </button>
        </div>
        <div className="m-dialog__body">
          {total !== null ? (
            <p>{moneyText(total) + ' in all. Creators see the date and method on their statement.'}</p>
          ) : null}
          <div className="a-field">
            <label className="a-field__label" htmlFor={uid + '-date'}>
              Paid date
            </label>
            <DatePicker id={uid + '-date'} value={date} onChange={setDate} />
          </div>
          <div className="a-field">
            <label className="a-field__label" htmlFor={uid + '-method'}>
              Method
            </label>
            <Dropdown
              id={uid + '-method'}
              value={method}
              onChange={(v) => {
                const m = v as PaidFields['method'];
                setMethod(m);
                setReference(defaultRef(date, m));
              }}
              options={['Bank transfer', 'PayPal', 'Wise'].map((m) => ({ value: m, label: m }))}
            />
          </div>
          <div className="a-field">
            <label className="a-field__label" htmlFor={uid + '-ref'}>
              Reference
            </label>
            <input
              className="a-input"
              id={uid + '-ref'}
              required
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </div>
        </div>
        <div className="m-dialog__foot">
          <button className="a-button -secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="a-button -primary" type="submit">
            Mark as paid
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Reconciliation by month: a month opens the statements behind its difference, which can be paid from there */
export function Reconciliation({ months }: { months: ReconMonth[] }) {
  const pay = usePay();
  const [open, setOpen] = useState<string | null>(null);
  const [paying, setPaying] = useState<string | null>(null);
  const rows = months.map((m) => ({ ...m, paidNow: m.paid, diff: Math.round((m.locked - m.paid) * 100) / 100 }));
  const payMonth = rows.find((r) => r.month === paying);
  return (
    <div className="m-recon" role="table" aria-label="Reconciliation">
      <div className="m-recon__row -head" role="row">
        <span role="columnheader">Month</span>
        <span role="columnheader">Statements</span>
        <span role="columnheader">Locked total</span>
        <span role="columnheader">Paid out</span>
        <span role="columnheader">Difference</span>
      </div>
      {rows.length === 0 ? (
        <p className="m-recon__lead">No locked statements yet. Months appear here once they lock.</p>
      ) : null}
      {rows.map((r) => (
        <div className="m-recon__group" key={r.month} data-recon-month={r.month}>
          <div className="m-recon__row" role="row">
            <span role="cell" className="m-recon__month">
              <button
                type="button"
                className="m-recon__toggle"
                aria-expanded={open === r.month}
                aria-controls={'recon-' + r.month}
                onClick={() => setOpen(open === r.month ? null : r.month)}
              >
                <Icon name="i-chev" />
                {r.label}
              </button>
            </span>
            <span role="cell" data-label="Statements">
              {r.statements}
            </span>
            <span role="cell" data-label="Locked total" className="a-amount">
              {moneyText(r.locked)}
            </span>
            <span role="cell" data-label="Paid out" className="a-amount">
              {moneyText(r.paidNow)}
            </span>
            <span
              role="cell"
              data-label="Difference"
              className={'a-amount m-recon__diff' + (r.diff ? ' -open' : '')}
              data-recon-diff
            >
              {moneyText(r.diff)}
            </span>
          </div>
          {open === r.month ? (
            <div className="m-recon__drill" id={'recon-' + r.month}>
              {r.unpaid.length ? (
                <>
                  <p className="m-recon__lead">
                    {r.unpaid.length +
                      ' locked ' +
                      (r.unpaid.length === 1 ? 'statement is' : 'statements are') +
                      ' not paid yet. Together they make up the ' +
                      moneyText(r.diff) +
                      ' difference.'}
                  </p>
                  <ul className="m-recon__items">
                    {r.unpaid.map((u) => (
                      <li key={u.id} className="m-recon__item">
                        <span>
                          {u.creator}
                          <small>{u.brand + ', locked ' + u.lockedOn}</small>
                        </span>
                        <span className="a-status -locked">Unpaid</span>
                        <span className="a-amount">{moneyText(u.total)}</span>
                      </li>
                    ))}
                    <li className="m-recon__item -total">
                      <span>Unpaid total</span>
                      <span />
                      <span className="a-amount" data-recon-unpaid>
                        {moneyText(r.unpaid.reduce((a, u) => a + u.total, 0))}
                      </span>
                    </li>
                  </ul>
                  <button className="a-button -primary -sm" type="button" onClick={() => setPaying(r.month)}>
                    {'Mark ' + r.unpaid.length + ' as paid'}
                  </button>
                </>
              ) : (
                <p className="m-recon__lead">Every locked statement this month is paid. Nothing to reconcile.</p>
              )}
            </div>
          ) : null}
        </div>
      ))}
      <PayDialog
        open={!!payMonth}
        onClose={() => setPaying(null)}
        count={payMonth?.unpaid.length ?? 0}
        total={payMonth ? payMonth.unpaid.reduce((a, u) => a + u.total, 0) : null}
        onPaid={async (f) => {
          if (!payMonth) return;
          if (
            await pay(
              payMonth.unpaid.map((u) => u.id),
              f,
            )
          )
            setPaying(null);
        }}
      />
    </div>
  );
}

/** Payout batches: date, statements, total, method, reference */
export function PayoutBatches() {
  const { batches } = usePayouts();
  return (
    <div className="m-recon m-batches" role="table" aria-label="Payout batches">
      <div className="m-recon__row -head" role="row">
        <span role="columnheader">Paid on</span>
        <span role="columnheader">Statements</span>
        <span role="columnheader">Total</span>
        <span role="columnheader">Method</span>
        <span role="columnheader">Reference</span>
      </div>
      {batches.length === 0 ? <p className="m-recon__lead">No payouts recorded yet.</p> : null}
      {batches.map((b) => (
        <div className="m-recon__row" role="row" key={b.id ?? b.reference + b.date}>
          <span role="cell" className="m-recon__month">
            {b.date}
            <small>{'For ' + monthOnly(b.month) + ' statements'}</small>
          </span>
          <span role="cell" data-label="Statements">
            {b.statements}
          </span>
          <span role="cell" data-label="Total" className="a-amount">
            {moneyText(b.total)}
          </span>
          <span role="cell" data-label="Method">
            <span className="a-status -paid">{b.method}</span>
          </span>
          <span role="cell" data-label="Reference" className="u-mono">
            {b.reference}
          </span>
        </div>
      ))}
    </div>
  );
}
