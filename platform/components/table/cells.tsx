/* AIC Creator Platform: the quiet table's cells.
   Display strings ("$12,869.20, +$9,021 settling") become the table's markup: raised cents, a real
   minus, "about" for estimates, settling in its own style. Each cell type also has a text form (cellText), which
   is what Export CSV writes: what the cell says on screen, without its avatar. In a side sheet (`inSheet`) a cell
   drops its controls: the name is plain text, a link has no copy button, a unit is not repeated. */
import type { MouseEvent, ReactNode, Ref } from 'react';
import { Img } from '@/components/media/Img';
import { CopyButton } from '@/components/ui/CopyButton';
import { Icon } from '@/components/ui/Icon';
import { MidTrunc } from '@/components/ui/MidTrunc';

export const PILL: Record<string, string> = {
  settling: '-settling',
  final: '-final',
  adjustment: '-adjust',
  failed: '-fail',
  locked: '-locked',
  paid: '-paid',
  'pending review': '-settling',
  invited: '-settling',
  'not connected': '-settling',
  'invite sent': '-settling',
  new: '-settling',
  'under review': '-settling',
  applied: '-settling',
  'partly settling': '-settling',
  active: '-final',
  approved: '-final',
  live: '-final',
  connected: '-final',
  ended: '-neutral',
  draft: '-neutral',
  declined: '-neutral',
  scheduled: '-neutral',
};
const PLACE_ICON: Record<string, string> = {
  manychat: 'i-chat',
  'link-in-bio': 'i-bio',
  'facebook bio button': 'i-tap',
};
const MONEY = /^(about )?(−|-)?\$[\d,]+(\.\d\d)?/;
const AMOUNT = /^\$([\d,]+)(?:\.(\d\d))?$/;

function parseAmount(text: string) {
  let t = text.trim();
  const est = t.startsWith('about ');
  if (est) t = t.slice(6);
  const neg = t.startsWith('−') || t.startsWith('-');
  t = t.replace(/^[−-]+/, '');
  const m = t.match(AMOUNT);
  return m ? { est, neg, dollars: m[1], cents: m[2] } : null;
}

/** $1,234.56 with raised cents, a real minus, and 'about' for estimates; plus puts "+" before the "$" */
export function amount(text: string, settling = false, plus = false): ReactNode {
  const a = parseAmount(text);
  if (!a) return text;
  const cls = 'a-amount' + (a.neg ? ' -neg' : '') + (settling ? ' -settling' : '') + (a.est ? ' -projected' : '');
  return (
    <span className={cls}>
      {a.est ? <span className="a-amount__est">about </span> : null}
      {(a.neg ? '−' : '') + (plus ? '+' : '') + '$' + a.dollars}
      {a.cents ? <span className="a-amount__cents">{'.' + a.cents}</span> : null}
    </span>
  );
}

function amountText(text: string, plus = false): string {
  const a = parseAmount(text);
  if (!a) return text;
  return (
    (a.est ? 'about ' : '') + (a.neg ? '−' : '') + (plus ? '+' : '') + '$' + a.dollars + (a.cents ? '.' + a.cents : '')
  );
}

/** '$12,869.20, +$9,021 settling' read into its main amount and the small line under it */
function readMoney(text: string, settleCol: boolean) {
  const t = text.trim();
  let settling = settleCol;
  let rest = '';
  let head = t;
  const m = t.match(/^(.*?)( \(settling\)|, (.*))$/);
  if (m) {
    head = m[1];
    if (m[2] === ' (settling)') settling = true;
    else rest = m[3];
  }
  if (/^\$0(\.00)?$/.test(head)) settling = false;
  const sm = rest ? rest.match(/^(of it |\+)?(\$[\d,]+(?:\.\d\d)?|[\d,]+)( .*)$/) : null;
  return { t, head, settling, rest, sm };
}

/** '$12,869.20, +$9,021 settling' becomes an amount over a small settling line; '$81,640.25 (settling)' the settling style */
export function moneyCell(text: string, settleCol = false): ReactNode {
  const { t, head, settling, rest, sm } = readMoney(text, settleCol);
  if (!t) return null;
  const main = MONEY.test(head) ? amount(head, settling) : head;
  if (!rest) return main;
  let small: ReactNode = rest;
  if (sm) {
    const plus = sm[1] === '+';
    const pre = plus ? '' : sm[1] || '';
    const val = sm[2];
    const amt = val.startsWith('$') ? (
      amount(val, true, plus)
    ) : (
      <span className="a-amount -settling">{(plus ? '+' : '') + val}</span>
    );
    small = (
      <>
        {pre}
        {amt}
        {sm[3]}
      </>
    );
  }
  return (
    <>
      {main}
      <small>{small}</small>
    </>
  );
}

function moneyText(text: string, settleCol = false): string {
  const { t, head, rest, sm } = readMoney(text, settleCol);
  if (!t) return '';
  const main = MONEY.test(head) ? amountText(head) : head;
  if (!rest) return main;
  if (!sm) return main + ' ' + rest;
  const plus = sm[1] === '+';
  const val = sm[2];
  return (
    main +
    ' ' +
    (plus ? '' : sm[1] || '') +
    (val.startsWith('$') ? amountText(val, plus) : (plus ? '+' : '') + val) +
    sm[3]
  );
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** the avatar a person cell shows: their stock portrait, or their initials */
export function avatar(name: string, kind: string, portraits: Record<string, string>): ReactNode {
  if (kind === 'portrait' && portraits[name])
    return <Img src={portraits[name]} className="a-avatar" alt="" sizes="32px" />;
  return (
    <span className="a-initials" aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export function person(
  name: string,
  sub: string,
  pic: ReactNode,
  opts: {
    link?: string;
    opens?: (e: MouseEvent<HTMLButtonElement>) => void;
    inSheet?: boolean;
    openerRef?: Ref<HTMLButtonElement>;
    whoRef?: Ref<HTMLSpanElement>;
    whoFocusable?: boolean;
  },
): ReactNode {
  const nm = opts.inSheet ? (
    name
  ) : opts.link ? (
    <a className="m-table__link" href={opts.link}>
      {name}
    </a>
  ) : opts.opens ? (
    <button ref={opts.openerRef} className="m-table__link -sheet" type="button" data-row-open="" onClick={opts.opens}>
      {name}
    </button>
  ) : (
    name
  );
  return (
    <span ref={opts.whoRef} className="m-table__who" tabIndex={opts.whoFocusable ? -1 : undefined}>
      {pic}
      <span>
        {nm}
        {sub ? <small>{sub}</small> : null}
      </span>
    </span>
  );
}

/** a tracking link: "amazon.com/dp/…" with its last 6 characters kept, and a copy button for the full link */
export function linkCell(text: string, label: string, inSheet = false): ReactNode {
  // shown without its https://www., copied exactly as it was made: an added or missing tag would lose its sales
  const full = text.trim().replace(/^`+|`+$/g, '');
  const url = full.replace(/^https?:\/\/(www\.)?/, '');
  return (
    <span className="m-table__url" title={full}>
      <MidTrunc start={url.slice(0, -6)} end={url.slice(-6)} />
      {inSheet ? null : (
        <CopyButton className="a-iconButton m-table__copy" text={full} name={label}>
          {() => (
            <>
              <Icon name="i-copy" className="a-svg a-button__ico -copy" />
              <Icon name="i-check" className="a-svg a-button__ico -done" />
              <span className="sr-only">{'Copy the ' + label + ' link'}</span>
            </>
          )}
        </CopyButton>
      )}
    </span>
  );
}

/** the Form column: six weekly pills; `weeks` names each week (getFormWeeks, lib/data) */
export function formCell(text: string, weeks: string[]): ReactNode {
  if (!text.trim().startsWith('[')) return <span className="m-table__meta">{text.trim()}</span>;
  const vals = (text.match(/-?\d/g) || []).map((v) => parseInt(v, 10));
  return <FormPills values={vals} weeks={weeks} />;
}

/** six weekly form pills: up, level or down on the week before */
export function FormPills({ values, weeks }: { values: number[]; weeks: string[] }) {
  return (
    <span className="a-form">
      {values.map((v, i) => {
        const word = v > 0 ? 'up' : v < 0 ? 'down' : 'level';
        return (
          <span
            key={i}
            className={'a-form__pill' + (v > 0 ? ' -up' : v < 0 ? ' -down' : '')}
            role="img"
            aria-label={'Week of ' + (i < weeks.length ? weeks[i] : '') + ': sales ' + word}
          >
            <Icon name={v > 0 ? 'i-up' : v < 0 ? 'i-down' : 'i-flat'} />
          </span>
        );
      })}
    </span>
  );
}

export function placeNames(text: string): string[] {
  return text
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .flatMap((p) => (p.toLowerCase() === 'all three' ? ['ManyChat', 'Link-in-bio', 'Facebook bio button'] : [p]));
}

export function placesCell(text: string): ReactNode {
  return (
    <span className="m-table__places">
      {placeNames(text).map((n) => (
        <span key={n} className="a-iconTile -sm" title={n}>
          <Icon name={PLACE_ICON[n.toLowerCase()] || 'i-link'} />
          <span className="sr-only">{n}</span>
        </span>
      ))}
    </span>
  );
}

function pillWord(text: string): string {
  const t = text.trim();
  return t.toLowerCase().endsWith(' pill') ? t.slice(0, -5) : t;
}

export function pillClass(word: string): string {
  return PILL[word.toLowerCase()] || (word.toLowerCase().startsWith('partly settling') ? '-settling' : '-neutral');
}

export function pill(text: string): ReactNode {
  const t = pillWord(text);
  if (!t) return null;
  const cls = pillClass(t);
  if (cls === '-locked')
    return (
      <span className="a-status -locked">
        <Icon name="i-lock" />
        Locked
      </span>
    );
  return <span className={'a-status ' + cls}>{t}</span>;
}

/** what a cell says on screen, as Export CSV writes it */
export function cellText(
  type: string,
  v: string,
  ctx: { sub?: string; line?: string; linkbase?: string; settleRow?: boolean; toggleLabel?: string },
): string {
  switch (type) {
    case 'person':
    case 'lead': {
      const sub = ctx.line ?? ctx.sub;
      return v + (sub ? ' ' + sub : '');
    }
    case 'money':
      return moneyText(v, ctx.settleRow);
    case 'settle':
      return moneyText(v, true);
    case 'num':
      return v.indexOf(', ') > -1 ? moneyText(v) : v;
    case 'suffix':
      return (ctx.linkbase || '') + v.trim();
    case 'link':
      return v.trim().replace(/^`+|`+$/g, '');
    case 'pill':
      return pillWord(v);
    case 'places':
      return placeNames(v).join(' ');
    case 'form':
      return v.trim().startsWith('[') ? '' : v.trim();
    case 'toggle':
      return ctx.toggleLabel ?? '';
    default:
      return v.replace(/\s+/g, ' ').trim();
  }
}
