'use client';
/* AIC Creator Platform: the quiet table. Real <table> markup, one look everywhere.

   Header buttons sort (aria-sort). Inside a <TableBox> the rows follow its filters, a checkbox column feeds its
   bulk bar, and the active table's rows are what Export CSV writes. A row with a side sheet opens it from its name
   or anywhere on the row; on phones a wide table fades at the right edge while there is more to the side.
   Rows hide with the hidden attribute rather than leaving the DOM, so :last-child rules keep their rows. */
import { ApplicationLinkButton } from '@/components/partials/ApplicationLinkButton';
import { RowActionButton, type RowAction } from './RowAction';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import { usePathname } from 'next/navigation';
import { Img } from '@/components/media/Img';
import { useToast } from '@/components/providers/ToastProvider';
import { Icon } from '@/components/ui/Icon';
import { send } from '@/lib/actions';
import { retrySync } from '@/lib/actions/forms';
import { cx } from '@/lib/cx';
import { rangeToday } from '@/lib/range';
import type { TableData } from '@/lib/types';
import { csvValue } from '@/lib/client/files';
import { useSearchParam } from '@/lib/hooks/useUrl';
import { avatar, cellText, formCell, linkCell, moneyCell, person, pill, placeNames, placesCell } from './cells';
import { RowSheet, type SheetConfig } from './RowSheets';
import { RIGHT, UNSORTED, readSpec, rowId, slug, sortValue, timeValue, type Col, type TableSpec } from './spec';
import { useTableActive, useTableBox } from './TableBox';

export type DataTableProps = TableSpec & {
  /** rows with this Status get a "Copy invite link" button (approved applications) */
  copyInvite?: string;
  /** what the Id column holds: an application (Applications) or an invite (Users and roles) */
  copyInviteKind?: 'application' | 'invite';
  /** buttons on each row that run a server action with the row's values (RowAction) */
  rowActions?: RowAction[];
  data: TableData;
  /** creator name to their stock portrait (listFeaturedCreators) */
  portraits: Record<string, string>;
  /** the six form weeks (getFormWeeks) */
  weeks: string[];
  /** each row opens this side sheet of its own figures */
  sheet?: SheetConfig;
  /** names this table's rows in its box (selection, patches); defaults to the label */
  tableKey?: string;
  /** the table the box's Export CSV and Clear selection use (the shown month or view) */
  active?: boolean;
};

type RowRefs = { opener: RefObject<HTMLButtonElement | null>; who: RefObject<HTMLSpanElement | null> };

/** One row. It holds its name button (a click anywhere on the row opens the sheet from there, and focus returns
    to it) and its name cell (after a review decision, focus moves there a frame later, once the closing dialog has
    handed focus back). */
function TableRow({
  id,
  hidden,
  selected,
  sheet,
  onOpen,
  focus,
  onFocused,
  children,
}: {
  id?: string;
  hidden: boolean;
  selected: boolean;
  sheet: boolean;
  onOpen: (opener: HTMLElement) => void;
  focus: boolean;
  onFocused: () => void;
  children: (refs: RowRefs) => ReactNode;
}) {
  const opener = useRef<HTMLButtonElement>(null);
  const who = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!focus) return;
    const f = window.requestAnimationFrame(() => {
      who.current?.focus();
      onFocused();
    });
    return () => window.cancelAnimationFrame(f);
  }, [focus, onFocused]);
  const onClick = (e: MouseEvent<HTMLTableRowElement>) => {
    if ((e.target as Element).closest('a, button, input, label') || !opener.current) return;
    onOpen(opener.current);
  };
  return (
    <tr
      id={id}
      hidden={hidden}
      className={selected ? 'is-selected' : undefined}
      data-row={sheet ? '' : undefined}
      onClick={sheet ? onClick : undefined}
    >
      {children({ opener, who })}
    </tr>
  );
}

type Row = { key: string; ri: number; r: string[]; values: string[]; extra: string; search: string; noAction: boolean };

/** Whether a row has a filter's value in the filter's own column: "ManyChat" isn't "ManyChat growth", and a campaign
    called Glow isn't Summer Glow. A filter that names no column reads the whole row. */
function holds(head: string[], row: Row, name: string, value: string): boolean {
  const want = name.toLowerCase();
  const at = head.findIndex((h) => h.toLowerCase() === want || h.toLowerCase() === want + 's');
  if (at < 0) return row.search.includes(value.toLowerCase());
  const v = value.toLowerCase();
  const cell = (row.values[at] ?? '').toLowerCase();
  if (cell === v) return true;
  return (want === 'placement' ? placeNames(row.values[at] ?? '') : cell.split(',')).some(
    (x) => x.trim().toLowerCase() === v,
  );
}

export function DataTable(props: DataTableProps) {
  const inActive = useTableActive();
  const { data, portraits, weeks, sheet, tableKey, active = inActive } = props;
  const spec = useMemo(() => readSpec(data, props), [data, props]);
  const box = useTableBox();
  const toast = useToast();
  /* Retry now on a row with a hidden Id (sync monitoring): queue that brand's sync and say what the server answered */
  const [retrying, setRetrying] = useState<string | null>(null);
  const retryBrand = async (key: string, brandId: string) => {
    setRetrying(key);
    const answer = await send(retrySync, { brand_id: brandId });
    setRetrying(null);
    toast(answer.ok ? 'Sync queued. Figures update in a few minutes.' : answer.error);
  };
  const [sort, setSort] = useState<{ col: number; dir: 'ascending' | 'descending' } | null>(null);
  /* the row whose sheet is open, or was open last (a closed sheet keeps its row, so focus can go back to it) */
  const [sheetRow, setSheetRow] = useState<{ key: string; open: boolean; opener: HTMLElement | null } | null>(null);
  const openSheet = (key: string, opener: HTMLElement | null) => setSheetRow({ key, open: true, opener });
  const closeSheet = () => setSheetRow((s) => s && { ...s, open: false });
  const [scroll, setScroll] = useState({ wide: false, end: false, measured: false });
  const scrollRef = useRef<HTMLDivElement>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const tkey = tableKey ?? props.label;
  const { head, cols, extra } = spec;

  /* rows with their patches (a bulk action or a review decision), and what the filters read */
  const rows: Row[] = useMemo(
    () =>
      spec.rows.map((r, ri) => {
        /* a row is known by its record's id where it has one, so a tick or a decision stays with the right person when
           the list changes (a new application pushes every row down one) */
        const id = head.indexOf('Id') > -1 ? r[head.indexOf('Id')] : '';
        const key = tkey + ':' + (id || ri);
        const p = box?.patches[key];
        const values = p ? head.map((h, i) => (h in p ? p[h] : r[i])) : r;
        const extraValue = extra ? (p?.[extra.head] ?? extra.value) : '';
        /* "all three" placements match a ManyChat, Link-in-bio or Facebook bio button filter */
        const places = cols
          .filter((c) => c.type === 'places')
          .map((c) => placeNames(r[c.i] ?? '').join(' '))
          .join(' ');
        const search = (r.join(' ') + ' ' + places).toLowerCase();
        return { key, ri, r, values, extra: extraValue, search, noAction: !!p?.__noAction };
      }),
    [spec, head, extra, tkey, box?.patches, cols],
  );

  const filterOf = (row: Row) => (spec.filter !== null ? row.values[spec.filter] : row.extra);
  const shown = (row: Row) => {
    if (!box) return true;
    const q = box.query.trim().toLowerCase();
    if (box.chip && filterOf(row) !== box.chip) return false;
    if (q && row.search.indexOf(q) < 0) return false;
    for (const [name, v] of Object.entries(box.selects)) if (v && !holds(head, row, name, v)) return false;
    if (box.creator && !holds(head, row, 'creator', box.creator)) return false;
    return true;
  };

  const ordered = useMemo(() => {
    if (!sort) return rows;
    const col = cols[sort.col];
    const num = RIGHT.has(col.type);
    return rows.slice().sort((x, y) => {
      const tx = timeValue(x.values[col.i] ?? '');
      const ty = timeValue(y.values[col.i] ?? '');
      const a = sortValue(x.values[col.i] ?? '');
      const c = sortValue(y.values[col.i] ?? '');
      const d = num
        ? (parseFloat(a) || 0) - (parseFloat(c) || 0)
        : tx !== null && ty !== null
          ? tx - ty
          : a.localeCompare(c);
      return sort.dir === 'ascending' ? d : -d;
    });
  }, [rows, sort, cols]);

  const visible = rows.filter(shown);

  /* a table that pages itself (pageSize) pages the sorted, filtered rows; ?page=2 opens the second page, and
     a new filter or sort goes back to the first */
  const pageParam = useSearchParam('page');
  const size = props.pageSize ?? 0;
  const sig = box ? box.query + '|' + box.chip + '|' + JSON.stringify(box.selects) + '|' + JSON.stringify(sort) : '';
  const [pg, setPg] = useState<{ n: number; sig: string } | null>(null);
  const shownOrdered = ordered.filter(shown);
  const pages = size ? Math.max(1, Math.ceil(shownOrdered.length / size)) : 1;
  const want = pg ? (pg.sig === sig ? pg.n : 0) : pageParam ? parseInt(pageParam, 10) - 1 || 0 : 0;
  const page = Math.max(0, Math.min(pages - 1, want));
  const onPage = new Set(size ? shownOrdered.slice(page * size, (page + 1) * size).map((r) => r.key) : []);
  const inPage = (row: Row) => !size || onPage.has(row.key);

  /* on admin phones every wide table is a card list (name, key metric, status) unless it chose its cards */
  const path = usePathname() ?? '';
  const cards = useMemo(() => {
    if (spec.cards.size > 0 || !path.startsWith('/admin') || props.heat || cols.length < 4) return spec.cards;
    const metric =
      cols.find((c) => c.type === 'money') ?? cols.find((c) => c.type === 'num' || c.type === 'settle') ?? null;
    const status = cols.find((c) => c.type === 'pill') ?? null;
    return new Set([cols[0].shown, metric?.shown, status?.shown, extra?.head].filter((x): x is string => !!x));
  }, [spec.cards, path, props.heat, cols, extra]);

  /* heatmap columns, shaded by value against the largest cell */
  const heat = useMemo(() => new Set(props.heat ? props.heat.split('|').map((h) => h.trim()) : []), [props.heat]);
  const heatMax = useMemo(() => {
    let m = 0;
    rows.forEach((row) =>
      cols.forEach((c) => {
        if (!heat.has(c.shown)) return;
        const v = csvValue(row.values[c.i] ?? '');
        if (typeof v === 'number' && v > m) m = v;
      }),
    );
    return m;
  }, [rows, cols, heat]);
  const heatOf = (col: Col, row: Row): number | null => {
    if (!heat.has(col.shown) || !heatMax) return null;
    const v = csvValue(row.values[col.i] ?? '');
    return typeof v === 'number' ? v / heatMax : null;
  };
  const selectable = !!props.select && !!box;
  const isSelected = (row: Row) => selectable && box!.selected.has(row.key);
  const picked = rows.filter(isSelected).length;

  /* the header checkbox: checked when every row is, part-checked (a DOM property only) when some are */
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = picked > 0 && picked < rows.length;
  }, [picked, rows.length]);

  const sub = (r: string[]) => (spec.sub !== null ? r[spec.sub] : '');
  const toggleLabel = (col: Col, r: string[]) => col.shown + ', ' + r[cols[0].i];

  /* what Export CSV writes: the shown columns, as the cells read on screen */
  const csv = useCallback(
    (selectedOnly: boolean) => {
      /* one row per record (every page), raw numbers, ISO dates, the sub line (a handle) in its own column
         and Form as words ("up,flat,down") */
      const year = +rangeToday().slice(0, 4);
      const subHead = spec.sub !== null ? head[spec.sub] : null;
      const splitSub = (c: Col) =>
        (c.type === 'person' || c.type === 'lead') && c === cols[0] && !!subHead && !cols.some((x) => x.i === spec.sub);
      const out: string[][] = [
        cols.flatMap((c) => (splitSub(c) ? [c.shown, subHead!] : [c.shown])).concat(extra ? [extra.head] : []),
      ];
      const pick = selectedOnly ? ordered.filter((row) => box?.selected.has(row.key)) : ordered.filter(shown);
      const FORM: Record<string, string> = { '1': 'up', '0': 'flat', '-1': 'down' };
      pick.forEach((row) => {
        const r = row.values;
        out.push(
          cols
            .flatMap((c): string[] => {
              const v = c.i < r.length ? r[c.i] : '';
              if (splitSub(c)) return [v.trim(), sub(r)];
              if (c.type === 'money' || c.type === 'settle' || c.type === 'num') return [String(csvValue(v, year))];
              if (c.type === 'form')
                return [
                  v.trim().startsWith('[') ? (v.match(/-?\d/g) || []).map((x) => FORM[x] ?? x).join(',') : v.trim(),
                ];
              const joined = c.type === 'lead' ? spec.join[v.trim()] : undefined;
              const text = cellText(c.type, v, {
                sub: c.type === 'person' || c.type === 'lead' ? sub(r) : undefined,
                line: joined ? joined[1] : undefined,
                linkbase: props.linkbase,
                settleRow: spec.settlerow !== null && ['Settling', 'Settling pill'].includes(r[spec.settlerow].trim()),
                toggleLabel: toggleLabel(c, r),
              });
              return [c.type === 'link' || c.type === 'suffix' ? 'https://www.' + text : String(csvValue(text, year))];
            })
            .concat(extra ? [row.extra] : []),
        );
      });
      return out;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shown` reads the same box state listed here
    [cols, extra, ordered, box?.selected, box?.query, box?.chip, box?.selects, box?.creator, spec, props.linkbase],
  );

  useEffect(() => {
    if (box && active) box.registerTable(csv, selectAllRef.current);
  }, [box, active, csv]);

  useEffect(() => {
    box?.registerRows(tkey, (key) => {
      const row = rows.find((r) => r.key === key);
      if (!row) return undefined;
      const rec: Record<string, string> = Object.fromEntries(head.map((h, i) => [h, row.values[i]]));
      if (extra) rec[extra.head] = row.extra;
      return rec;
    });
  }, [box, tkey, rows, head, extra]);

  /* wide tables on phones: a right-edge fade says there is more to the side */
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const update = () => {
      const more = sc.scrollWidth - sc.clientWidth > 2;
      const end = !more || sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 2;
      setScroll((s) => (s.wide === more && s.end === end && s.measured ? s : { wide: more, end, measured: true }));
    };
    update();
    sc.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(sc);
    return () => {
      sc.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, []);

  const sortBy = (ci: number) => {
    const col = cols[ci];
    const num = RIGHT.has(col.type);
    const now = sort && sort.col === ci ? sort.dir : 'none';
    let dir: 'ascending' | 'descending' = now === 'descending' ? 'ascending' : 'descending';
    if (!num && now === 'none') dir = 'ascending';
    setSort({ col: ci, dir });
  };

  const headCells: ReactNode[] = [];
  if (props.select)
    headCells.push(
      <th key="sel" className="m-table__check -stickCheck" scope="col">
        <input
          ref={selectAllRef}
          className="a-check"
          type="checkbox"
          aria-label="Select all rows"
          checked={rows.length > 0 && picked === rows.length}
          onChange={(e) =>
            box?.setSelected(
              visible.map((r) => r.key),
              e.target.checked,
            )
          }
        />
      </th>,
    );
  cols.forEach((col, ci) => {
    const cls = 'm-table__th -' + col.type + (RIGHT.has(col.type) ? ' -r' : '') + (ci === 0 ? ' -stick' : '');
    if (UNSORTED.has(col.type))
      headCells.push(
        <th key={ci} className={cls} scope="col">
          {col.shown}
        </th>,
      );
    else
      headCells.push(
        <th key={ci} className={cls} scope="col" aria-sort={sort && sort.col === ci ? sort.dir : 'none'}>
          <button className="m-table__sort" type="button" onClick={() => sortBy(ci)}>
            {col.shown}
            <Icon name="i-chev" className="a-svg m-table__sortIco" />
          </button>
        </th>,
      );
  });
  if (extra)
    headCells.push(
      <th key="extra" className="m-table__th -pill" scope="col">
        {extra.head}
      </th>,
    );
  if (spec.action || props.copyInvite || props.rowActions?.length)
    headCells.push(
      <th key="act" className="m-table__th -act" scope="col">
        <span className="sr-only">Actions</span>
      </th>,
    );

  const cell = (col: Col, row: Row, inSheet: boolean, refs?: RowRefs): ReactNode => {
    const r = row.values;
    const v = col.i < r.length ? r[col.i] : '';
    const to = spec.rowlinks.get(col.i);
    let link: string | undefined = !to
      ? undefined
      : to.id < 0
        ? to.base
        : r[to.id]
          ? to.base + encodeURIComponent(r[to.id])
          : undefined;
    if (col.type === 'lead' && props.hash && cols[0].i === col.i) link = '#' + slug(v);
    switch (col.type) {
      case 'person':
        return person(v, sub(r), avatar(v, props.avatar || 'initials', portraits), {
          link,
          inSheet,
          opens: sheet && !link ? (e) => openSheet(row.key, e.currentTarget) : undefined,
          openerRef: refs?.opener,
          whoRef: refs?.who,
          whoFocusable: !inSheet && !!box?.patches[row.key]?.__decided,
        });
      case 'lead': {
        let label: string | undefined;
        if (props.arialabel && link)
          label = props.arialabel.replace(/\[([^\]]+)\]/g, (_m, k: string) => r[head.indexOf(k)]);
        const name = link ? (
          <a className="m-table__link" aria-label={label} href={link}>
            {v}
          </a>
        ) : (
          v
        );
        const key = v.trim();
        const joined = spec.join[key];
        /* a row the join gives no product art (a new campaign) gets a branded tile with its initials */
        const fallback = (line: string) => (
          <span className="m-table__prod">
            <span className="a-thumb m-table__thumb m-artTile" aria-hidden="true">
              <span className="m-artTile__mark">
                {key
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((w) => w[0]?.toUpperCase())
                  .join('')}
              </span>
              <span className="m-artTile__name">{key}</span>
            </span>
            <span className="m-table__lead">
              {name}
              {line ? <small>{line}</small> : null}
            </span>
          </span>
        );
        if (props.join && (!joined || !(spec.photos[key] || joined[0] || '').trim()))
          return fallback(joined ? joined[1] : '');
        if (!joined)
          return (
            <span className="m-table__lead">
              {name}
              {spec.sub !== null ? <small>{r[spec.sub]}</small> : null}
            </span>
          );
        const photo = spec.photos[key] || joined[0];
        return (
          <span className="m-table__prod">
            <Img
              src={/^https:\/\//.test(photo.trim()) ? photo.trim() : photo.trim() + '.jpg'}
              className={'a-thumb m-table__thumb' + (key in spec.photocls ? ' ' + spec.photocls[key] : '')}
              alt=""
              sizes={props.thumbsizes || '44px'}
            />
            <span className="m-table__lead">
              {name}
              <small>{joined[1]}</small>
            </span>
          </span>
        );
      }
      case 'money':
        return moneyCell(
          v,
          spec.settlerow !== null && ['Settling', 'Settling pill'].includes(r[spec.settlerow].trim()),
        );
      case 'settle':
        return moneyCell(v, true);
      case 'num': {
        const body = v.indexOf(', ') > -1 ? moneyCell(v) : v;
        return col.shown in spec.units && !inSheet ? (
          <>
            {body}
            <span className="m-table__unit">{spec.units[col.shown]}</span>
          </>
        ) : (
          body
        );
      }
      case 'suffix':
        return linkCell(
          (props.linkbase || '') + v.trim(),
          (r[head.indexOf('Creator')] + ' ' + r[head.indexOf('Placement')]).trim(),
          inSheet,
        );
      case 'pill':
        return pill(v);
      case 'link': {
        const who = head.indexOf('Creator') > -1 ? r[head.indexOf('Creator')] : '';
        const where = head.indexOf('Placement') > -1 ? r[head.indexOf('Placement')] : '';
        return linkCell(v, (who + ' ' + where).trim(), inSheet);
      }
      case 'form':
        return formCell(v, weeks);
      case 'places':
        return placesCell(v);
      case 'toggle':
        return inSheet ? null : (
          <label className="a-switch">
            <input
              type="checkbox"
              role="switch"
              defaultChecked={v.trim().toLowerCase() === 'on'}
              onChange={() => toast('Saved')}
            />
            <span className="sr-only">{toggleLabel(col, r)}</span>
          </label>
        );
      case 'wait': {
        const n = v.trim().match(/^(\d+)/);
        const late =
          !!n && parseInt(n[1], 10) >= 5; /* design call: a review waiting five days or more shows in brick */
        return <span className={'m-table__wait' + (late ? ' -late' : '')}>{v}</span>;
      }
      case 'meta':
        return (
          <span className="m-table__meta">
            {link ? (
              <a className="m-table__link" href={link}>
                {v}
              </a>
            ) : (
              v
            )}
          </span>
        );
      default:
        return link ? (
          <a className="m-table__link" href={link}>
            {v}
          </a>
        ) : (
          v
        );
    }
  };

  const labelled = !!sheet || !!props.unit || cards.size > 0;
  // an invited person without an account yet (approved application, or a pending invite): their setup link
  const copyCell = (r: string[]): ReactNode => {
    const statusAt = head.indexOf('Status');
    const idAt = head.indexOf('Id');
    return props.copyInvite && statusAt > -1 && idAt > -1 && r[statusAt].trim() === props.copyInvite ? (
      <ApplicationLinkButton id={r[idAt]} name={r[cols[0].i]} kind={props.copyInviteKind} />
    ) : null;
  };
  /* the row's own action buttons (rowActions), each only where its column matches */
  const rowButtons = (r: string[]): ReactNode => {
    const list = (props.rowActions ?? []).filter(
      (x) => !x.when || x.when.values.includes((r[head.indexOf(x.when.col)] ?? '').trim()),
    );
    if (!list.length) return null;
    return list.map((x) => (
      <RowActionButton
        key={x.label}
        a={x}
        who={r[cols[0].i] ?? ''}
        values={Object.fromEntries(
          Object.entries(x.fields).map(([k, c]) => [k, c.startsWith('=') ? c.slice(1) : (r[head.indexOf(c)] ?? '')]),
        )}
      />
    ));
  };
  const actionCell = (row: Row): ReactNode => {
    const a = spec.action;
    const r = row.values;
    if (props.rowActions?.length) {
      const own = rowButtons(r);
      const copy = copyCell(r);
      return own || copy ? (
        <span className="m-table__acts">
          {copy}
          {own}
        </span>
      ) : null;
    }
    if (!a) return copyCell(r);
    const show = !row.noAction && (a.col === null || a.values.includes(r[a.col].trim()));
    if (!show) return copyCell(r);
    const who = <span className="sr-only">{' ' + r[cols[0].i]}</span>;
    if (a.href)
      return (
        <a
          className="a-button -secondary m-table__act"
          // {Column} in the link takes the row's value for that column (a brand's slug, say)
          href={a.href.replace(/\{([A-Za-z ]+)\}/g, (_, c: string) => encodeURIComponent(r[head.indexOf(c)] ?? ''))}
        >
          {a.label}
          {who}
        </a>
      );
    if (a.label === 'Retry now') {
      const idAt = head.indexOf('Id');
      const brandId = idAt > -1 ? r[idAt] : '';
      // a retry needs the brand: a row without one has nothing to retry (never a pretend attempt)
      if (!brandId) return null;
      const busy = retrying === row.key;
      return (
        <button
          className={cx('a-button -secondary m-table__act', busy && 'is-syncing')}
          type="button"
          disabled={busy}
          onClick={() => void retryBrand(row.key, brandId)}
        >
          {busy ? (
            'Syncing'
          ) : (
            <>
              {a.label}
              {who}
            </>
          )}
        </button>
      );
    }
    const rowRecord = Object.fromEntries(head.map((h, i) => [h, r[i]]));
    return (
      <button
        className="a-button -secondary m-table__act"
        type="button"
        onClick={(e) => box?.setAction({ label: a.label, key: row.key, row: rowRecord, opener: e.currentTarget })}
      >
        {a.label}
        {who}
      </button>
    );
  };

  const openRowData = sheetRow ? rows.find((r) => r.key === sheetRow.key) : undefined;

  return (
    <div
      className={cx(
        'm-table',
        cards.size > 0 && '-cards',
        size > 0 && '-paged',
        scroll.measured && scroll.wide && 'is-wide',
        scroll.measured && scroll.end && 'is-end',
      )}
      id={props.id}
    >
      <div ref={scrollRef} className="m-table__scroll" tabIndex={0} role="region" aria-label={props.label}>
        <table className="m-table__t">
          <thead>
            <tr>{headCells}</tr>
          </thead>
          <tbody>
            {ordered.map((row) => {
              // a table that pages itself draws only the page in view (thousands of hidden rows slow the screen);
              // filters, sorting, selection and CSV all work on the data, not the drawn rows
              if (size > 0 && (!shown(row) || !inPage(row))) return null;
              const r = row.values;
              return (
                <TableRow
                  key={row.key}
                  id={rowId(spec, props, row.r)}
                  hidden={!shown(row) || !inPage(row)}
                  selected={isSelected(row)}
                  sheet={!!sheet}
                  onOpen={(opener) => openSheet(row.key, opener)}
                  focus={box?.focusRow === row.key}
                  onFocused={() => box?.setFocusRow(null)}
                >
                  {(refs) => (
                    <>
                      {props.select && (
                        <td className="m-table__check -stickCheck">
                          <input
                            className="a-check"
                            type="checkbox"
                            aria-label={'Select ' + r[cols[0].i]}
                            checked={isSelected(row)}
                            onChange={(e) => box?.setSelected([row.key], e.target.checked)}
                          />
                        </td>
                      )}
                      {cols.map((col, ci) => (
                        <td
                          key={ci}
                          className={cx(
                            '-' + col.type,
                            RIGHT.has(col.type) && '-r',
                            ci === 0 && '-stick',
                            heatOf(col, row) !== null && '-heat',
                          )}
                          style={
                            heatOf(col, row) !== null
                              ? ({ '--heat': (0.06 + 0.6 * heatOf(col, row)!).toFixed(3) } as React.CSSProperties)
                              : undefined
                          }
                          data-label={labelled ? col.shown : undefined}
                          data-card={cards.has(col.shown) ? '' : undefined}
                        >
                          {cell(col, row, false, refs)}
                        </td>
                      ))}
                      {extra && (
                        <td className="-pill" data-card={cards.has(extra.head) ? '' : undefined}>
                          {pill(row.extra)}
                        </td>
                      )}
                      {(spec.action || props.copyInvite || props.rowActions?.length) && (
                        <td className="-act">{actionCell(row)}</td>
                      )}
                    </>
                  )}
                </TableRow>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="m-table__empty" hidden={visible.length > 0 || !box}>
        {/* a table with no rows at all says so plainly; "nothing matches" is only for rows the filters hide */}
        {rows.length === 0 && !props.empty
          ? 'Nothing here yet.'
          : (props.empty ?? (
              <>
                {'Nothing matches these filters. '}
                <button className="a-link" type="button" onClick={() => box?.clearFilters()}>
                  Clear filters
                </button>
              </>
            ))}
      </p>
      {size && shownOrdered.length > size ? (
        <div className="m-pager">
          <span>
            {page * size + 1 + ' to ' + Math.min((page + 1) * size, shownOrdered.length) + ' of ' + shownOrdered.length}
          </span>
          <span className="m-pager__btns">
            {/* at either end the pressed button turns disabled, so focus moves to the other one */}
            <button
              className="a-button -secondary -sm"
              type="button"
              disabled={page === 0}
              onClick={(e) => {
                const self = e.currentTarget;
                const other = self.nextElementSibling as HTMLButtonElement | null;
                flushSync(() => setPg({ n: page - 1, sig }));
                if (self.disabled) other?.focus();
              }}
            >
              Previous
            </button>
            <button
              className="a-button -secondary -sm"
              type="button"
              disabled={page >= pages - 1}
              onClick={(e) => {
                const self = e.currentTarget;
                const other = self.previousElementSibling as HTMLButtonElement | null;
                flushSync(() => setPg({ n: page + 1, sig }));
                if (self.disabled) other?.focus();
              }}
            >
              Next
            </button>
          </span>
        </div>
      ) : null}
      {props.caption ? <p className="m-table__caption u-note">{props.caption}</p> : null}
      {sheet && (
        <RowSheet
          config={sheet}
          open={!!sheetRow?.open}
          onClose={closeSheet}
          opener={sheetRow?.opener ?? null}
          record={openRowData ? Object.fromEntries(head.map((h, i) => [h, openRowData.values[i]])) : null}
          extra={extra && openRowData ? { head: extra.head, value: openRowData.extra } : extra}
          picture={openRowData ? avatar(openRowData.values[cols[0].i], props.avatar || 'initials', portraits) : null}
          cellFor={(name) => {
            if (!openRowData) return null;
            if (extra && name === extra.head) return pill(openRowData.extra);
            const col = cols.find((c) => head[c.i] === name);
            return col ? <Fragment>{cell(col, openRowData, true)}</Fragment> : undefined;
          }}
          hasCell={(name) => (extra && name === extra.head) || cols.some((c) => head[c.i] === name)}
        />
      )}
    </div>
  );
}
