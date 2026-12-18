/* AIC Creator Platform: a statement, as the summary row in a statements list and as the document itself.
   Used by /creator, /creator/statements and the admin statement view. Figures come from lib/data. */
import { Money } from '@/components/ui/Money';
import { monthName, monthOnly, moneyText } from '@/lib/format';
import { placementName } from '@/lib/placements';
import type { StatementDoc } from '@/lib/types';

/** the what and the amount of a statements row: "November statement / Ready to lock after Dec 14 ... $1,206.80 Settling" */
export function StatementSummary({ doc }: { doc: StatementDoc }) {
  const refund = doc.adjustments.find((a) => a.amount < 0);
  const note = doc.inReview ? (
    <small>
      {'Every sale is in; AIC is checking it before it locks'}
      {doc.expectedPayout ? '. Next payout, expected ' + doc.expectedPayout : ''}
    </small>
  ) : doc.status === 'settling' ? (
    <small>
      {'Ready to lock after ' + doc.lockAfter}
      {doc.expectedPayout ? '. Next payout, expected ' + doc.expectedPayout : ''}
    </small>
  ) : doc.paidOn ? (
    <small className="m-paidNote">{'Paid on ' + doc.paidOn + ' via ' + doc.payoutMethod}</small>
  ) : refund ? (
    <small>
      {'Includes a '}
      <span className="a-amount -neg">{moneyText(refund.amount)}</span>
      {' refund adjustment'}
    </small>
  ) : (
    <small>{doc.brand + ', ' + doc.campaign}</small>
  );
  return (
    <>
      <span className="m-statements__what">
        {monthOnly(doc.month) + ' statement'}
        {note}
      </span>
      {doc.inReview ? (
        <span className="m-statements__end">
          <span className="a-amount">
            <Money v={doc.total} />
          </span>
          <span className="a-status -final">In review</span>
        </span>
      ) : doc.status === 'settling' ? (
        <span className="m-statements__end">
          <span className="a-amount -settling">
            <Money v={doc.total} />
          </span>
          <span className="a-status -settling">Settling</span>
        </span>
      ) : (
        <span className="m-statements__end">
          <span className="a-amount">
            <Money v={doc.total} />
          </span>
          {doc.paidOn ? <span className="a-status -paid">Paid</span> : <StatusLocked />}
        </span>
      )}
    </>
  );
}

function StatusLocked() {
  return (
    <span className="a-status -locked">
      <svg className="a-svg" aria-hidden="true">
        <use href="#i-lock" />
      </svg>
      Locked
    </span>
  );
}

/** the statement document; `added` and `total` are the adjustments an admin has just added, and the total with them;
    `stage` names a statement that is not locked yet more exactly than Settling (the admin view: Final, Approved) */
export function StatementSheet({
  doc,
  label,
  refundNote,
  added = [],
  total = doc.total,
  stage,
}: {
  doc: StatementDoc;
  label: string;
  refundNote: string;
  added?: { label: string; amount: number }[];
  total?: number;
  stage?: { label: string; tone: 'settling' | 'final'; note: string };
}) {
  const settling = doc.status === 'settling';
  // a creator's final month waiting for AIC's check reads as In review, not Settling (the admin view names its stage)
  stage ??= doc.inReview
    ? { label: 'In review', tone: 'final', note: 'Every sale is in; AIC is checking it before it locks' }
    : undefined;
  return (
    <article className="m-sheet" aria-label={label}>
      <div className="m-sheet__head">
        <div className="m-sheet__who">
          <p className="u-caps">Statement</p>
          <p className="m-sheet__name">{doc.creatorName}</p>
          <p className="m-sheet__meta">{'@' + doc.handle}</p>
          <p className="m-sheet__meta">{monthName(doc.month)}</p>
          <p className="m-sheet__meta">{doc.brand}</p>
        </div>
        {settling ? (
          <div className="m-sheet__status">
            <span className={'a-status -' + (stage?.tone ?? 'settling')}>{stage?.label ?? 'Settling'}</span>
            <small>{stage?.note ?? 'Ready to lock after ' + doc.lockAfter}</small>
            {doc.expectedPayout ? <small>{'Next payout, expected ' + doc.expectedPayout}</small> : null}
          </div>
        ) : (
          <div className="m-sheet__status">
            {doc.paidOn ? <span className="a-status -paid">Paid</span> : <StatusLocked />}
            {doc.approvedOn ? <small>{'Approved ' + doc.approvedOn}</small> : null}
            {doc.lockedOn ? <small>{'Locked ' + doc.lockedOn}</small> : null}
            {doc.paidOn ? <small>{'Paid on ' + doc.paidOn + ' via ' + doc.payoutMethod}</small> : null}
          </div>
        )}
      </div>
      <div className="m-sheet__lines">
        {doc.lines.map((l) => (
          <p className="m-sheet__line" key={l.placement + ':' + l.rate}>
            <span>{'Commission, ' + placementName(l.placement) + ', ' + l.rate + '% of ' + moneyText(l.base)}</span>
            <span className={settling ? 'a-amount -settling' : 'a-amount'}>
              <Money v={l.amount} />
            </span>
          </p>
        ))}
        {doc.retainer !== undefined && (
          <p className="m-sheet__line">
            <span>{'Retainer, ' + monthOnly(doc.month)}</span>
            <span className="a-amount">
              <Money v={doc.retainer} />
            </span>
          </p>
        )}
        {doc.adjustments.concat(added).map((a, i) => (
          <p className="m-sheet__line" key={i}>
            <span className="-adj">{a.label}</span>
            <span className={a.amount < 0 ? 'a-amount -neg' : 'a-amount'}>
              <Money v={a.amount} />
            </span>
          </p>
        ))}
      </div>
      <p className="m-sheet__total">
        <span>Total</span>
        <span className={settling ? 'a-amount -settling' : 'a-amount'}>
          <Money v={total} />
        </span>
      </p>
      <div className="m-sheet__notes">
        <p className="u-note">
          Attribution data uses a 14 day window, so sales figures keep updating for two weeks after each click.
        </p>
        <p className="u-note">{refundNote}</p>
      </div>
      {doc.basis ? <HowCalculated doc={doc} basis={doc.basis} /> : null}
    </article>
  );
}

/** "How this is calculated": the period, the status split of the sales base, and how it ties to
    the other screens */
function HowCalculated({ doc, basis }: { doc: StatementDoc; basis: NonNullable<StatementDoc['basis']> }) {
  const base = doc.lines.reduce((a, l) => a + l.base, 0);
  const commission = doc.lines.reduce((a, l) => a + l.amount, 0);
  return (
    <details className="m-howCalc">
      <summary>How this is calculated</summary>
      <dl className="m-howCalc__list">
        <div>
          <dt>Period</dt>
          <dd>{basis.period + ', calendar month'}</dd>
        </div>
        <div>
          <dt>Sales base</dt>
          <dd>
            {moneyText(base) + ' attributed sales: ' + moneyText(basis.finalSales) + ' final'}
            {basis.finalThrough ? ' (through ' + basis.finalThrough + ')' : ''}
            {basis.settlingSales ? ' plus ' + moneyText(basis.settlingSales) + ' still settling' : ''}
          </dd>
        </div>
        <div>
          <dt>Commission</dt>
          <dd>{"Each placement's sales times its rate, " + moneyText(commission) + ' in all'}</dd>
        </div>
        <div>
          <dt>Total</dt>
          <dd>Commission plus the month&apos;s retainer plus any refund adjustments</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            {doc.inReview
              ? 'In review: every sale is in, and AIC checks the statement before it locks'
              : doc.status === 'settling'
                ? 'Settling: sales from the last 14 days can still change until it locks after ' + doc.lockAfter
                : 'Final and locked' + (doc.paidOn ? ', paid on ' + doc.paidOn + ' via ' + doc.payoutMethod : '')}
          </dd>
        </div>
      </dl>
      {basis.notes.map((n) => (
        <p className="u-note" key={n}>
          {n}
        </p>
      ))}
    </details>
  );
}
