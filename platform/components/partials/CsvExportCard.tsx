'use client';
/* AIC Creator Platform: the CSV export card. Every choice follows the date range (the shared picker: presets, a
   custom range) and comes from the server for those dates: sales by day, by creator, by placement, the tracking
   links with their figures, and (admins) statements. Raw numbers, ISO dates, every row. A real download, then the
   shared toast. */
import { useState } from 'react';
import { DateRangeProvider, useDateRange } from '@/components/providers/DateRangeProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { DateRangeButton } from '@/components/ui/DateRange';
import { Dropdown } from '@/components/ui/Dropdown';
import { Icon } from '@/components/ui/Icon';
import { send } from '@/lib/actions';
import { exportCsv } from '@/lib/actions/forms';
import { downloadText, toCsv } from '@/lib/client/files';

const CHOICES: [string, string][] = [
  ['sales-by-day', 'Sales by day'],
  ['sales-by-creator', 'Sales by creator'],
  ['sales-by-placement', 'Sales by placement'],
  ['tracking-links', 'Tracking links'],
  ['statements', 'Statements'],
];

type Props = {
  /** the brand card: the brand being viewed */
  brandId?: string;
  /** the admin card: every brand to choose from (and "All brands") */
  brands?: { id: string; name: string }[];
};

function Card({ brandId, brands }: Props) {
  const toast = useToast();
  const { range } = useDateRange();
  const admin = !!brands;
  const [what, setWhat] = useState('sales-by-day');
  const [brand, setBrand] = useState('all');
  const [busy, setBusy] = useState(false);

  async function exportFile() {
    setBusy(true);
    const chosen = admin ? brand : brandId;
    const a = await send(exportCsv, {
      what,
      from: range.start,
      to: range.end,
      ...(chosen ? { brand_id: chosen } : {}),
    });
    setBusy(false);
    if (!a.ok) {
      toast(a.error);
      return;
    }
    const who = admin ? (brands!.find((b) => b.id === brand)?.name ?? 'all-brands') : '';
    const slug = who
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    downloadText(
      toCsv(a.rows, +range.end.slice(0, 4)),
      ['aic', slug, what, range.start, 'to', range.end].filter(Boolean).join('-') + '.csv',
    );
    toast(
      a.rows.length > 1 ? 'Your CSV is downloading.' : 'Your CSV is downloading. Nothing was recorded in those dates.',
    );
  }

  return (
    <section className="m-card m-csv" aria-labelledby="csv-title">
      <h2 className="o-settings__title" id="csv-title">
        CSV export
      </h2>
      <p className="o-settings__body">Choose what to export and a date range.</p>
      {admin && (
        <div className="a-field -inline">
          <label className="a-field__label" htmlFor="csv-brand">
            Brand
          </label>
          <Dropdown
            id="csv-brand"
            className="-pill"
            value={brand}
            onChange={setBrand}
            options={[{ value: 'all', label: 'All brands' }, ...brands!.map((b) => ({ value: b.id, label: b.name }))]}
          />
        </div>
      )}
      <fieldset className="a-field m-csv__what">
        <legend className="sr-only">CSV export</legend>
        <div className="m-choices -row">
          {CHOICES.filter(([v]) => v !== 'statements' || admin).map(([v, label]) => (
            <label key={v} className="m-choice">
              <input type="radio" name="csv_what" value={v} checked={what === v} onChange={() => setWhat(v)} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="m-csv__foot">
        <DateRangeButton align="start" />
        <button className="a-button -primary" type="button" onClick={exportFile} disabled={busy}>
          <Icon name="i-download" />
          {busy ? 'Preparing…' : 'Export CSV'}
        </button>
      </div>
    </section>
  );
}

export function CsvExportCard(props: Props) {
  return (
    <DateRangeProvider>
      <Card {...props} />
    </DateRangeProvider>
  );
}
