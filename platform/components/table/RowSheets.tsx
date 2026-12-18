'use client';
/* AIC Creator Platform: row side sheets. Rows that led nowhere open a sheet of
   their own figures: every word is here, and the values come from the row (the same cell markup as the table,
   without its controls). A row the sheet has no value for leaves its line out; the first line that shows drops
   its top rule.

   brandCreator   brand creators and each campaign's Creators tab. Brands never see earnings, rates or statements.
   adminCreator   admin creators: Active, Invited and Applied each show their own lines (Social accounts on Applied
                  sheets). Imani Brooks's row opens her full page instead.
   adminStatement admin statements: no Approve or Lock here, the page's bulk actions do that. */
import Link from 'next/link';
import { useRef, type ReactNode } from 'react';
import { SideSheet } from '@/components/ui/Dialog';
import { Icon } from '@/components/ui/Icon';
import { cx } from '@/lib/cx';
import { slug } from './spec';

export type SheetConfig =
  | { kind: 'brandCreator'; note: string; campaign?: string }
  | {
      kind: 'adminCreator';
      variant: 'active' | 'invited' | 'applied';
      status?: string;
      note: string;
      rules: string[];
      statementsHref: string;
    }
  | { kind: 'adminStatement'; month: string; rules: string[]; lockAfter: string };

type Props = {
  config: SheetConfig;
  open: boolean;
  onClose: () => void;
  /** the row's name button, where focus goes back */
  opener: HTMLElement | null;
  /** the row: head name to value (with any patch applied) */
  record: Record<string, string> | null;
  extra: { head: string; value: string } | null;
  picture: ReactNode;
  /** the row's own cell for a column, in sheet form; undefined when the table has no such column */
  cellFor: (column: string) => ReactNode | undefined;
  hasCell: (column: string) => boolean;
};

type Line = { dt: string; dd: ReactNode; show: boolean; total?: boolean };

const enc = (v: string) => encodeURIComponent(v);
const zeroOrNone = (v: string) => /^-?\$0\.00$/.test(v.replace(/−/g, '-'));

export function RowSheet({ config, open, onClose, opener, record, extra, picture, cellFor, hasCell }: Props) {
  /* the close button takes focus when the sheet opens */
  const closeRef = useRef<HTMLButtonElement>(null);
  const c: Record<string, string> = { ...(record ?? {}) };
  if (extra && !(extra.head in c)) c[extra.head] = extra.value;
  if (!c.Campaign) c.Campaign = c.Campaigns || (config.kind === 'brandCreator' ? (config.campaign ?? '') : '');
  if (!c.Creator && c.Applicant) c.Creator = c.Applicant;
  const name = c.Creator ?? '';

  /* one dl line from the row: its cell when the table shows that column, else the row's own value */
  const field = (column: string, dt: string, extraShow = true, total = false): Line => {
    if (hasCell(column)) {
      const v = (c[column] ?? '').trim();
      return { dt, dd: cellFor(column), show: extraShow && (v !== '' || (!!extra && column === extra.head)), total };
    }
    return { dt, dd: c[column] ?? '', show: extraShow && !!c[column], total };
  };
  const fixed = (dt: string, dd: string, show: boolean): Line => ({ dt, dd, show });

  let label = 'Details for ' + name;
  let sub = c.Handle ?? '';
  let pillSlot = false;
  let lines: Line[] = [];
  let notes: ReactNode[] = [];
  let links: ReactNode[] = [];
  const rulesLink = (rules: string[]) =>
    rules.includes(name) ? (
      <a key="rules" className="a-button -secondary" href={'/admin/commissions?creator=' + enc(name)} onClick={onClose}>
        Commission rules
      </a>
    ) : null;

  if (config.kind === 'brandCreator') {
    lines = [
      field('Campaign', 'Campaign'),
      field('Placements', 'Placements'),
      // a campaign's own table counts from its start; the Creators page, the last 30 days
      field('Clicks', config.campaign ? 'Clicks' : 'Clicks, 30 days'),
      field('Purchases', 'Purchases'),
      field('Final sales', 'Final sales'),
      field('Settling', 'Settling'),
      field('Form', 'Form, last 6 weeks'),
    ];
    notes = [
      <p key="n" className="m-rowSheet__note">
        {config.note}
      </p>,
    ];
    links = [
      <a key="links" className="a-button -secondary" href={'/brand/links?creator=' + enc(name)} onClick={onClose}>
        Tracking links
      </a>,
      c.Campaign ? (
        <a key="camp" className="a-button -secondary" href={'/brand/campaigns#' + slug(c.Campaign)} onClick={onClose}>
          {c.Campaign}
        </a>
      ) : null,
    ];
  } else if (config.kind === 'adminCreator') {
    const v = config.variant;
    pillSlot = true;
    const earnedCol = Object.keys(c).find((k) => k.startsWith('Earned, ')) ?? 'Earned';
    lines = [
      field('Social accounts', 'Social accounts', v === 'applied'),
      field('Email', 'Email'),
      field('Brands', 'Brands', v !== 'applied'),
      fixed('Brands', 'None yet', v === 'applied'),
      field('Campaigns', 'Campaigns', v !== 'applied'),
      fixed('Campaigns', 'None yet', v === 'applied'),
      field('Placements', 'Placements', v === 'active'),
      fixed('Placements', 'None yet', v === 'invited'),
      field('Placements', 'Applied with', v === 'applied'),
      field('Clicks', 'Clicks, 30 days'),
      field('Final sales', 'Final sales, 30 days'),
      // the month column is named for the current month ("Earned, December")
      field(earnedCol, earnedCol),
    ];
    if (v === 'active')
      notes = [
        <p key="n" className="m-rowSheet__note">
          {config.note}
        </p>,
      ];
    if (v === 'invited')
      notes = [
        <p key="n" className="m-rowSheet__note">
          {'Invited to ' + (c.Campaigns ?? '') + '. Their links appear once they accept and choose placements.'}
        </p>,
      ];
    links = [
      rulesLink(config.rules),
      v === 'active' ? (
        <a key="st" className="a-button -secondary" href={config.statementsHref} onClick={onClose}>
          Statements and payouts
        </a>
      ) : null,
      v === 'applied' ? (
        <Link key="app" className="a-button -secondary" href="/admin/applications" onClick={onClose}>
          Review application
        </Link>
      ) : null,
    ];
    if (config.status && !c.Status) c.Status = config.status;
  } else {
    label = name + ', ' + config.month + ' statement';
    sub = (c.Brand ?? '') + ', ' + config.month;
    pillSlot = true;
    lines = [
      field('Commission', 'Commission'),
      field('Retainer', 'Retainer'),
      field('Adjustments', 'Adjustments'),
      field('Total', 'Total', true, true),
    ];
    const st = c.Status;
    notes = [
      !zeroOrNone(c.Adjustments ?? '') ? (
        <p key="adj" className="m-rowSheet__note">
          {'Includes a ' + (c.Adjustments ?? '') + ' adjustment'}
        </p>
      ) : null,
      st === 'Settling' ? (
        <p key="st" className="m-rowSheet__note">
          {'Ready to lock after ' + config.lockAfter}
        </p>
      ) : null,
      st === 'Approved' ? (
        <p key="ap" className="m-rowSheet__note">
          Approved, ready to lock
        </p>
      ) : null,
      st === 'Locked' ? (
        <p key="lk" className="m-rowSheet__note">
          Locked
        </p>
      ) : null,
    ];
    links = [rulesLink(config.rules)];
  }

  /* the pill: the row's Status cell, or the same pill grammar for a status the table doesn't show */
  let pill: ReactNode = null;
  if (pillSlot) {
    if (hasCell('Status')) pill = cellFor('Status');
    else if (c.Status)
      pill = (
        <span
          className={
            'a-status ' + (/^(active|approved|final|live|connected)$/i.test(c.Status) ? '-final' : '-settling')
          }
        >
          {c.Status}
        </span>
      );
  }
  const firstShown = lines.findIndex((l) => l.show);

  /* closed, the sheet keeps only its frame; it is filled from the row that opens it */
  if (!record)
    return (
      <SideSheet className="m-rowSheet" open={false} onClose={onClose}>
        {null}
      </SideSheet>
    );

  return (
    <SideSheet
      className="m-rowSheet"
      aria-label={label}
      open={open}
      onClose={onClose}
      focusRef={closeRef}
      returnFocus={() => opener}
    >
      <div className="m-rowSheet__head">
        <div className="m-rowSheet__who">
          {record && (
            <>
              {picture}
              <div>
                <p className="m-rowSheet__name">{name}</p>
                {sub ? <p className="m-rowSheet__sub">{sub}</p> : null}
              </div>
            </>
          )}
        </div>
        {pillSlot && <div className="m-rowSheet__pill">{pill}</div>}
        <button
          className="a-iconButton m-rowSheet__close"
          type="button"
          aria-label="Close"
          ref={closeRef}
          onClick={onClose}
        >
          <Icon name="i-close" />
        </button>
      </div>
      <dl className="m-rowSheet__rows">
        {lines.map((l, i) => (
          <div
            key={i}
            className={cx('m-rowSheet__row', l.total && '-total', i === firstShown && 'is-first')}
            hidden={!l.show}
          >
            <dt>{l.dt}</dt>
            <dd>{l.show ? l.dd : null}</dd>
          </div>
        ))}
      </dl>
      {notes}
      <div className="m-rowSheet__links">{links}</div>
    </SideSheet>
  );
}
