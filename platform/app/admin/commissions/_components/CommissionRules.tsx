'use client';
/* AIC Creator Platform: commission rules.
   - Pick any creator on a campaign (one entry per creator and campaign: rates are per campaign): type 2
     or more letters, or narrow by brand and campaign first (?creator= opens one, by name or creator:campaign key).
   - A creator starts on their campaign's default rates (or the brand's, where the campaign has none). Changing a
     field makes it an override, marked as such; "Use defaults" puts the defaults back.
   - Campaign and brand defaults edit in the same form (Defaults table, Edit).
   - One Save writes a rule from an effective date on the server (lib/server/commissions.ts); every changed field
     joins the history, and the brand's open statements are worked out again with the new rates.
   - Unsaved edits: picking someone else asks first, and leaving the page gets the browser's warning.
   - Rates go from 0 to 150%. The retainer is a creator's own (defaults carry none, so the field isn't offered
     there), and it counts on the statement of each month it's in force on the 1st: the form says which month
     that is for the chosen date. */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { useSession } from '@/components/session/useSession';
import { Dialog, DialogClose, DialogX } from '@/components/ui/Dialog';
import { Icon } from '@/components/ui/Icon';
import { send } from '@/lib/actions';
import { saveCommissionRule } from '@/lib/actions/forms';
import type { CommissionChange, CommissionDefault, CommissionSetup, Rates } from '@/lib/data/commissions';
import { moneyText } from '@/lib/format';
import { MAX_RATE_PCT } from '@/lib/placements';
import { useSearchParam } from '@/lib/hooks/useUrl';
import { Dropdown } from '@/components/ui/Dropdown';
import { DatePicker } from '@/components/ui/DatePicker';

type Key = keyof Rates;
type Values = Record<Key, string>;
type Target = { kind: 'creator'; key: string } | { kind: 'default'; id: string };

const RATE_ERROR = 'Enter a percentage from 0 to ' + MAX_RATE_PCT + '.';
const MONEY_ERROR = 'Enter an amount of $0 or more.';
const ROWS: { key: Key; icon: string; label: string }[] = [
  { key: 'mc', icon: 'i-chat', label: 'ManyChat' },
  { key: 'mcg', icon: 'i-chart', label: 'ManyChat growth' },
  { key: 'lib', icon: 'i-bio', label: 'Link-in-bio' },
  { key: 'fb', icon: 'i-tap', label: 'Facebook bio button' },
  { key: 'ret', icon: 'i-file', label: 'Monthly retainer' },
];
const MAX_RESULTS = 8;

const defaultId = (d: CommissionDefault) => d.campaignId ?? d.brandId;
const defaultLabel = (d: CommissionDefault) => (d.campaign ? d.campaign + ' default' : d.brand + ' default');
const valuesOf = (r: Rates): Values => ({
  mc: String(r.mc),
  mcg: String(r.mcg),
  lib: String(r.lib),
  fb: String(r.fb),
  ret: r.ret.toFixed(2),
});
/** a typed amount ("$1,250", "500.00") as a number; NaN when it isn't one */
const amount = (v: string) => parseFloat(v.replace(/[$,\s]/g, ''));
const shown = (k: Key, v: string) => (k === 'ret' ? moneyText(amount(v) || 0) : v + '%');
const ratesOf = (v: Values): Rates => ({
  mc: parseFloat(v.mc),
  mcg: parseFloat(v.mcg),
  lib: parseFloat(v.lib),
  fb: parseFloat(v.fb),
  ret: amount(v.ret) || 0,
});

/** the summary line for a set of rates */
export function ruleSummary(who: string, r: Rates): string {
  return (
    who +
    ' earns ' +
    r.mc +
    '% of ManyChat sales, ' +
    r.mcg +
    '% of ManyChat growth sales, ' +
    r.lib +
    '% of link-in-bio sales and ' +
    r.fb +
    '% of Facebook bio button sales' +
    (r.ret > 0 ? ', plus a ' + moneyText(r.ret) + ' monthly retainer.' : '.')
  );
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
/** the first statement month a retainer from this date counts on: a retainer counts for each month it's in force
    on the 1st (lib/server/money/rules.ts), so from the 1st it's that month, otherwise the next */
export function firstRetainerMonth(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return '';
  const month = d === 1 ? m : m === 12 ? 1 : m + 1;
  const year = d === 1 || m < 12 ? y : y + 1;
  return MONTH_NAMES[month - 1] + ' ' + year;
}

function dateText(iso: string): string {
  const d = new Date(iso + 'T12:00:00');
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function CommissionRules({ setup, initial, today }: { setup: CommissionSetup; initial: string; today: string }) {
  const toast = useToast();
  const me = useSession('admin');
  const param = useSearchParam('creator');
  const { creators } = setup;

  /* what is stored (this visit's saves on top of the stand-ins) */
  const [defaults, setDefaults] = useState<CommissionDefault[]>(setup.defaults);
  const [overrides, setOverrides] = useState<Record<string, { rates: Rates; effectiveFrom: string }>>(() =>
    Object.fromEntries(setup.overrides.map((o) => [o.key, { rates: o.rates, effectiveFrom: o.effectiveFrom }])),
  );
  const [history, setHistory] = useState<CommissionChange[]>(setup.history);

  /* the picker */
  const [brand, setBrand] = useState('');
  const [campaign, setCampaign] = useState('');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Target | null>(null);
  const fromParam = param ? (creators.find((c) => c.key === param || c.name === param)?.key ?? null) : null;
  const target: Target = picked ?? { kind: 'creator', key: fromParam ?? initial };

  /* the form */
  const [edits, setEdits] = useState<Values | null>(null);
  const [effective, setEffective] = useState(today);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [pending, setPending] = useState<Target | null>(null);

  const brands = useMemo(() => [...new Set(creators.map((c) => c.brand))].sort(), [creators]);
  const campaigns = useMemo(
    () => [...new Set(creators.filter((c) => !brand || c.brand === brand).map((c) => c.campaign))].sort(),
    [creators, brand],
  );

  const q = query.trim().toLowerCase();
  const narrowed = brand !== '' || campaign !== '';
  const matches = useMemo(
    () =>
      creators.filter(
        (c) =>
          (!brand || c.brand === brand) &&
          (!campaign || c.campaign === campaign) &&
          (q.length < 2 || c.name.toLowerCase().includes(q) || c.handle.includes(q.replace(/^@/, ''))),
      ),
    [creators, brand, campaign, q],
  );
  const listOpen = q.length >= 2 || narrowed;

  /* the default a creator inherits: their campaign's, else their brand's */
  const inherited = (key: string): CommissionDefault | undefined => {
    const c = creators.find((x) => x.key === key);
    if (!c) return undefined;
    return (
      defaults.find((d) => d.kind === 'campaign' && d.campaignId === c.campaignId && !d.unset) ??
      defaults.find((d) => d.kind === 'brand' && d.brandId === c.brandId && !d.unset)
    );
  };

  const creator = target.kind === 'creator' ? creators.find((c) => c.key === target.key) : undefined;
  const editingDefault = target.kind === 'default' ? defaults.find((d) => defaultId(d) === target.id) : undefined;
  const base = creator ? inherited(creator.key) : undefined;
  const override = creator ? overrides[creator.key] : undefined;
  const stored: Values = valuesOf(
    // with nothing set anywhere a creator earns 0%, as the statements have it
    (editingDefault?.unset
      ? defaults.find((d) => d.kind === 'brand' && d.brandId === editingDefault.brandId && !d.unset)?.rates
      : undefined) ??
      editingDefault?.rates ??
      override?.rates ??
      base?.rates ?? { mc: 0, mcg: 0, lib: 0, fb: 0, ret: 0 },
  );
  const values = edits ?? stored;
  // a default carries no retainer: retainers are each creator's own
  const rows = editingDefault ? ROWS.filter(({ key }) => key !== 'ret') : ROWS;
  // the same retainer typed another way ("$500" for "500.00") is no change
  const same = (k: Key, a: string, b: string) => (k === 'ret' ? (amount(a) || 0) === (amount(b) || 0) : a === b);
  // a default not set yet can be saved as it stands (the brand's rates, made the campaign's own)
  const dirty =
    edits !== null && (!!editingDefault?.unset || rows.some(({ key }) => !same(key, edits[key], stored[key])));
  const who = creator?.name ?? (editingDefault ? defaultLabel(editingDefault) : '');

  /* leaving the page with unsaved edits gets the browser's own warning */
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function go(t: Target) {
    setPicked(t);
    setEdits(null);
    setErrors({});
    setQuery('');
  }
  function pick(t: Target) {
    if (dirty) setPending(t);
    else go(t);
  }

  function setField(k: Key, v: string) {
    setEdits({ ...values, [k]: v });
  }

  function applyDefaults() {
    if (base) setEdits(valuesOf(base.rates));
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const bad: Partial<Record<Key, string>> = {};
    for (const { key } of rows) {
      const raw = values[key].trim().replace(/[$,\s]/g, '');
      const n = parseFloat(raw);
      if (key === 'ret') {
        if (raw && (!/^\d+(\.\d{1,2})?$/.test(raw) || n < 0)) bad[key] = MONEY_ERROR;
      } else if (!raw || !/^\d{1,3}(\.\d{1,2})?$/.test(raw) || n < 0 || n > MAX_RATE_PCT) bad[key] = RATE_ERROR;
    }
    setErrors(bad);
    const first = rows.find(({ key }) => bad[key]);
    if (first) {
      document.getElementById('r-' + first.key)?.focus();
      return;
    }
    if (!dirty) return;
    const fields: Record<string, string> = {
      target: editingDefault ? editingDefault.kind : 'creator',
      brand_id: editingDefault ? editingDefault.brandId : (creator?.brandId ?? ''),
      rate_manychat: values.mc.trim(),
      rate_link_in_bio: values.lib.trim(),
      rate_facebook_bio_button: values.fb.trim(),
      rate_manychat_growth: values.mcg.trim(),
      retainer: editingDefault ? '0' : values.ret.trim() || '0',
      effective_from: effective,
    };
    if (editingDefault?.campaignId) fields.campaign_id = editingDefault.campaignId;
    if (creator && !editingDefault) {
      fields.creator_id = creator.creatorId;
      fields.campaign_id = creator.campaignId;
    }
    const answer = await send(saveCommissionRule, fields);
    if (!answer.ok) {
      window.dispatchEvent(new CustomEvent('aic:action-error', { detail: answer.error }));
      return;
    }
    const from = dateText(effective);
    const changes: CommissionChange[] = rows
      .filter(({ key }) => !same(key, values[key], stored[key]))
      .map(({ key, label }) => ({
        when: 'Just now',
        who: me.name,
        subject: who,
        field: label,
        from: shown(key, stored[key]),
        to: shown(key, values[key]),
        effectiveFrom: from,
      }));
    const rates = ratesOf(values);
    if (editingDefault) {
      setDefaults((ds) =>
        ds.map((d) => (d === editingDefault ? { ...d, rates, effectiveFrom: from, unset: false } : d)),
      );
    } else if (creator) {
      const same = base && ROWS.every(({ key }) => rates[key] === base.rates[key]);
      setOverrides((o) => {
        const next = { ...o };
        if (same) delete next[creator.key];
        else next[creator.key] = { rates, effectiveFrom: from };
        return next;
      });
    }
    setHistory((h) => [...changes, ...h]);
    setEdits(null);
    setQuery('');
    const retainerChanged = !editingDefault && !same('ret', values.ret, stored.ret) && amount(values.ret) > 0;
    toast(
      'Saved. The new rates apply from ' +
        from +
        (answer.until ? ' until ' + dateText(answer.until) + ', when the rates already set for then start' : '') +
        (retainerChanged ? '; the retainer first counts on the ' + firstRetainerMonth(effective) + ' statement.' : '.'),
    );
  }

  const isOverride = (k: Key) =>
    !!creator && !!base && (k === 'ret' ? amount(values[k]) || 0 : parseFloat(values[k])) !== base.rates[k];
  const customCount = (d: CommissionDefault) => Object.keys(overrides).filter((n) => inherited(n) === d).length;

  return (
    <>
      {/* the picker: brand, campaign, and a search over every creator */}
      <div className="m-toolbar m-crPick">
        <div className="a-field -inline">
          <label className="a-field__label" htmlFor="cr-brand">
            Brand
          </label>
          <Dropdown
            id="cr-brand"
            className="-pill"
            value={brand}
            onChange={(v) => {
              setBrand(v);
              setCampaign('');
            }}
            options={[{ value: '', label: 'All brands' }, ...brands.map((b) => ({ value: b, label: b }))]}
          />
        </div>
        <div className="a-field -inline">
          <label className="a-field__label" htmlFor="cr-campaign">
            Campaign
          </label>
          <Dropdown
            id="cr-campaign"
            className="-pill"
            value={campaign}
            onChange={setCampaign}
            options={[{ value: '', label: 'All campaigns' }, ...campaigns.map((c) => ({ value: c, label: c }))]}
          />
        </div>
        <div className="a-field -inline m-crPick__search">
          <label className="a-field__label" htmlFor="cr-pick">
            Creator
          </label>
          <input
            className="a-input"
            id="cr-pick"
            type="search"
            role="combobox"
            aria-expanded={listOpen ? 'true' : 'false'}
            aria-controls="cr-results"
            aria-autocomplete="list"
            autoComplete="off"
            placeholder={'Search ' + creators.length + ' creators by name or handle'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {listOpen && (
            <div className="m-crPick__list" id="cr-results">
              {matches.length === 0 ? (
                <p className="m-crPick__none">No creator matches. Check the spelling, or clear the brand filter.</p>
              ) : (
                <ul role="listbox" aria-label="Creators">
                  {matches.slice(0, MAX_RESULTS).map((c) => (
                    <li key={c.key} role="option" aria-selected={creator?.key === c.key}>
                      <button type="button" onClick={() => pick({ kind: 'creator', key: c.key })}>
                        <span className="m-crPick__name">{c.name}</span>
                        <span className="m-crPick__meta">
                          {'@' + c.handle + ', ' + c.brand + ', ' + c.campaign}
                          {overrides[c.key] ? ', custom rates' : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {matches.length > MAX_RESULTS && (
                <p className="m-crPick__more">{matches.length - MAX_RESULTS} more. Keep typing to narrow the list.</p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* the form for one creator, or for a brand or campaign default */}
      <form className="m-rules m-crForm" noValidate onSubmit={save}>
        <div className="m-crForm__head">
          <div>
            <h2 className="o-settings__title">{who}</h2>
            <p className="m-crForm__sub">
              {creator
                ? creator.brand +
                  ', ' +
                  creator.campaign +
                  '. ' +
                  (override
                    ? 'Custom rates since ' + override.effectiveFrom + '.'
                    : base
                      ? 'On the ' + defaultLabel(base) + '.'
                      : 'No rates set yet, here or for the brand: they earn 0% until you set some.')
                : editingDefault
                  ? (editingDefault.campaign
                      ? 'Every creator in ' + editingDefault.campaign + ' without custom rates.'
                      : 'Every campaign of ' + editingDefault.brand + ' without its own default.') +
                    (editingDefault.unset ? ' Not set yet.' : ' In force since ' + editingDefault.effectiveFrom + '.')
                  : ''}
            </p>
          </div>
          {creator && (
            <span className={'a-status ' + (override ? '-adjust' : '-neutral')}>
              {override ? 'Custom rates' : 'Default rates'}
            </span>
          )}
        </div>
        {rows.map(({ key, icon, label }) => {
          const rate = key !== 'ret';
          const input = (
            <input
              className="a-input"
              id={'r-' + key}
              type="text"
              inputMode="decimal"
              value={values[key]}
              onChange={(e) => setField(key, e.target.value)}
              aria-invalid={errors[key] ? 'true' : 'false'}
              aria-describedby={'r-' + key + '-err r-' + key + '-def' + (key === 'ret' ? ' r-ret-when' : '')}
            />
          );
          return (
            <div className="m-rule" key={key}>
              <span className="m-rule__name">
                <span className="a-iconTile">
                  <Icon name={icon} />
                </span>
                <label htmlFor={'r-' + key}>{label}</label>
              </span>
              {rate ? (
                <span className="a-field__suffix m-rule__input">
                  {input}
                  <span aria-hidden="true">%</span>
                </span>
              ) : (
                <span className="a-field__prefix m-rule__input">
                  <span aria-hidden="true">$</span>
                  {input}
                </span>
              )}
              <span className="m-rule__def" id={'r-' + key + '-def'}>
                {creator && base ? (
                  isOverride(key) ? (
                    <>
                      <span className="a-status -adjust">Override</span>
                      {' default ' + shown(key, String(key === 'ret' ? base.rates.ret.toFixed(2) : base.rates[key]))}
                    </>
                  ) : (
                    'Default'
                  )
                ) : null}
              </span>
              <p className="a-field__error m-rule__err" id={'r-' + key + '-err'}>
                {errors[key] ?? ''}
              </p>
              {key === 'ret' && (
                <p className="a-field__help m-rule__err" id={'r-ret-when'}>
                  {'Paid on each monthly statement it’s in force on the 1st. From ' +
                    dateText(effective) +
                    ', it first counts on the ' +
                    firstRetainerMonth(effective) +
                    ' statement' +
                    (effective.endsWith('-01') ? '.' : ': to include this month, set the date to the 1st.')}
                </p>
              )}
            </div>
          );
        })}
        <div className="m-crForm__foot">
          <div className="a-field -inline">
            <label className="a-field__label" htmlFor="cr-from">
              Effective from
            </label>
            <DatePicker id="cr-from" value={effective} onChange={setEffective} />
          </div>
          <div className="m-crForm__acts">
            {creator && base && (override || dirty) && (
              <button className="a-button -secondary" type="button" onClick={applyDefaults}>
                Use defaults
              </button>
            )}
            {dirty && (
              <button className="a-button -secondary" type="button" onClick={() => setEdits(null)}>
                Discard
              </button>
            )}
            <button className="a-button -primary" type="submit" disabled={!dirty}>
              Save changes
            </button>
          </div>
        </div>
        <p className="m-rules__summary" aria-live="polite">
          {dirty ? 'Unsaved: ' : ''}
          {ruleSummary(creator ? creator.name : 'Each creator on this default', ratesOf(values))}
        </p>
      </form>

      {/* defaults per brand and campaign */}
      <section className="m-card m-crSec" aria-labelledby="cr-defaults">
        <h2 className="o-settings__title" id="cr-defaults">
          Default rates
        </h2>
        <p className="m-crSec__intro">
          An invite starts with the campaign&apos;s default rates, or the brand&apos;s where the campaign has none. The
          rates on the invite are then the creator&apos;s own: changing a default later doesn&apos;t change them.
        </p>
        <div className="m-crTable">
          <table className="m-crTable__t">
            <thead>
              <tr>
                <th scope="col">Default</th>
                <th scope="col">ManyChat</th>
                <th scope="col">ManyChat growth</th>
                <th scope="col">Link-in-bio</th>
                <th scope="col">Facebook bio button</th>
                <th scope="col">In force since</th>
                <th scope="col">Custom rates</th>
                <th scope="col">
                  <span className="sr-only">Edit</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {defaults.map((d) => (
                <tr key={defaultId(d)} className={d.kind === 'brand' ? 'is-brand' : undefined}>
                  <th scope="row">
                    {d.campaign ?? d.brand}
                    <small>{d.campaign ? d.brand : 'Brand default'}</small>
                  </th>
                  {d.unset ? (
                    <td colSpan={5}>
                      {d.kind === 'campaign' &&
                      defaults.some((b) => b.kind === 'brand' && b.brandId === d.brandId && !b.unset)
                        ? 'Follows the brand default'
                        : 'Not set: invites start at 0%'}
                    </td>
                  ) : (
                    <>
                      <td>{d.rates.mc}%</td>
                      <td>{d.rates.mcg}%</td>
                      <td>{d.rates.lib}%</td>
                      <td>{d.rates.fb}%</td>
                      <td>{d.effectiveFrom}</td>
                    </>
                  )}
                  <td>{customCount(d)}</td>
                  <td>
                    <button
                      className="a-button -secondary -sm"
                      type="button"
                      onClick={() => {
                        pick({ kind: 'default', id: defaultId(d) });
                        document.getElementById('cr-pick')?.scrollIntoView({ block: 'center' });
                      }}
                    >
                      {d.unset ? 'Set' : 'Edit'}
                      <span className="sr-only">{' ' + defaultLabel(d)}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* recent changes */}
      <section className="m-card m-crSec" aria-labelledby="cr-history">
        <h2 className="o-settings__title" id="cr-history">
          Change history
        </h2>
        <div className="m-crTable">
          <table className="m-crTable__t">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">Rule</th>
                <th scope="col">Change</th>
                <th scope="col">Applies from</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h, i) => (
                <tr key={i + h.when + h.subject + h.field}>
                  <td>{h.when}</td>
                  <td>{h.who}</td>
                  <th scope="row">{h.subject}</th>
                  <td>
                    {h.field + ': '}
                    <span className="m-crTable__old">{h.from}</span>
                    {' to '}
                    <strong>{h.to}</strong>
                  </td>
                  <td>{h.effectiveFrom}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <Dialog
        className="m-dialog"
        id="cr-unsaved"
        aria-labelledby="cr-unsaved-title"
        open={pending !== null}
        onClose={() => setPending(null)}
        initialFocus="native"
      >
        <div className="m-dialog__head">
          <h2 className="m-dialog__title" id="cr-unsaved-title">
            Discard your changes?
          </h2>
          <DialogX />
        </div>
        <div className="m-dialog__body">
          <p>{'You changed ' + who + "'s rates and haven't saved them."}</p>
        </div>
        <div className="m-dialog__foot">
          <DialogClose className="a-button -secondary">Keep editing</DialogClose>
          <button
            className="a-button -danger"
            type="button"
            onClick={() => {
              const t = pending;
              setPending(null);
              if (t) go(t);
            }}
          >
            Discard changes
          </button>
        </div>
      </Dialog>
    </>
  );
}
