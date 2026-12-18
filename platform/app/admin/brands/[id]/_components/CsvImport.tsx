'use client';
/* AIC Creator Platform: the Amazon CSV import (the fallback while API access isn't available, or for tags made by
   hand in the Amazon Ads console). Two files, each checked before anything is saved:
   - Tags: the console's Attribution tags. Check the file, give each tag its campaign, creator and placement, then
     import them as links (used exactly as Amazon made them).
   - Report: the console's performance report. Check the file (how many rows match imported links), then import its
     figures. The server does the checking and saving (lib/server/amazon/csv-import.ts). */
import { useState } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { send } from '@/lib/actions';
import { importAmazonCsv } from '@/lib/actions/forms';
import { PLACEMENT_NAME, PLACEMENT_ORDER } from '@/lib/placements';

type Choice = { id: string; name: string; creators: { id: string; name: string }[] };
type TagRow = {
  line: number;
  campaign: string;
  adGroup: string;
  creative: string | null;
  url: string;
  existing: boolean;
};
type Pick = { campaign: string; creator: string; placement: string };

export function CsvImport({ brandId, campaigns }: { brandId: string; campaigns: Choice[] }) {
  const toast = useToast();
  const [kind, setKind] = useState<'tags' | 'report'>('tags');
  const [csv, setCsv] = useState('');
  const [file, setFile] = useState('');
  const [busy, setBusy] = useState(false);
  const [tags, setTags] = useState<TagRow[] | null>(null);
  const [report, setReport] = useState<{
    rows: number;
    matched: number;
    unmatched: number;
    from: string;
    to: string;
  } | null>(null);
  const [picks, setPicks] = useState<Record<number, Pick>>({});

  const reset = () => {
    setTags(null);
    setReport(null);
    setPicks({});
  };

  async function readFile(f: File | undefined) {
    reset();
    if (!f) {
      setCsv('');
      setFile('');
      return;
    }
    setFile(f.name);
    setCsv(await f.text());
  }

  async function check() {
    if (!csv) {
      toast('Choose a CSV file first.');
      return;
    }
    setBusy(true);
    const a = await send(importAmazonCsv, { brand_id: brandId, kind, step: 'preview', csv });
    setBusy(false);
    if (!a.ok) {
      toast(a.error);
      return;
    }
    if (kind === 'tags') setTags((a.tags ?? []) as TagRow[]);
    else setReport(a.report ?? null);
  }

  const assigned = tags
    ? tags
        .filter((t) => !t.existing)
        .map((t) => ({ t, p: picks[t.line] }))
        .filter(({ p }) => p?.campaign && p.creator && p.placement)
    : [];

  async function commit() {
    setBusy(true);
    const a = await send(importAmazonCsv, {
      brand_id: brandId,
      kind,
      step: 'commit',
      csv,
      ...(kind === 'tags'
        ? { assign: assigned.map(({ t, p }) => [t.line, p.campaign, p.creator, p.placement].join('|')) }
        : {}),
    });
    setBusy(false);
    if (!a.ok) {
      toast(a.error);
      return;
    }
    toast(
      kind === 'tags'
        ? (a.created ?? 0) + ' links imported' + (a.skipped ? ', ' + a.skipped + ' already there.' : '.')
        : 'Figures imported for ' + (a.report?.matched ?? 0) + ' rows.',
    );
    reset();
    setCsv('');
    setFile('');
  }

  const set = (line: number, k: keyof Pick, v: string) =>
    setPicks((p) => {
      const cur = p[line] ?? { campaign: '', creator: '', placement: '' };
      return { ...p, [line]: { ...cur, [k]: v, ...(k === 'campaign' ? { creator: '' } : {}) } };
    });

  return (
    <section className="m-card o-csvImport" aria-labelledby="ci-title">
      <h2 className="o-settings__title" id="ci-title">
        Import from Amazon (CSV)
      </h2>
      <p className="o-settings__body">
        For tags made by hand in the Amazon Ads console, and their performance report. Every file is checked before
        anything is saved.
      </p>
      <fieldset className="a-field">
        <legend className="a-field__label">What the file holds</legend>
        <div className="m-choices -row">
          <label className="m-choice">
            <input
              type="radio"
              name="ci_kind"
              checked={kind === 'tags'}
              onChange={() => {
                setKind('tags');
                reset();
              }}
            />
            Attribution tags
          </label>
          <label className="m-choice">
            <input
              type="radio"
              name="ci_kind"
              checked={kind === 'report'}
              onChange={() => {
                setKind('report');
                reset();
              }}
            />
            Performance report
          </label>
        </div>
      </fieldset>
      <div className="a-field">
        <label className="a-field__label" htmlFor="ci-file">
          CSV file
        </label>
        <input
          className="a-input"
          id="ci-file"
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => readFile(e.currentTarget.files?.[0])}
        />
        {file && <p className="a-field__help">{file}</p>}
      </div>
      <div className="m-card__actions">
        <button type="button" className="a-button -secondary" disabled={busy || !csv} onClick={check}>
          Check the file
        </button>
      </div>

      {tags && (
        <div className="o-csvImport__result">
          <p className="o-settings__body">
            {tags.length +
              (tags.length === 1 ? ' tag' : ' tags') +
              ' in the file. Give each new one its campaign, creator and placement.'}
          </p>
          <div className="m-crTable">
            <table className="m-crTable__t">
              <thead>
                <tr>
                  <th scope="col">Line</th>
                  <th scope="col">Tag</th>
                  <th scope="col">Campaign</th>
                  <th scope="col">Creator</th>
                  <th scope="col">Placement</th>
                </tr>
              </thead>
              <tbody>
                {tags.map((t) => {
                  const p = picks[t.line] ?? { campaign: '', creator: '', placement: '' };
                  const camp = campaigns.find((c) => c.id === p.campaign);
                  return (
                    <tr key={t.line}>
                      <td>{t.line}</td>
                      <th scope="row">
                        {t.campaign + ' / ' + t.adGroup + (t.creative ? ' / ' + t.creative : '')}
                        {t.existing && <small> Already imported</small>}
                      </th>
                      {t.existing ? (
                        <td colSpan={3}>Already a link</td>
                      ) : (
                        <>
                          <td>
                            <select
                              className="a-input"
                              aria-label={'Campaign for line ' + t.line}
                              value={p.campaign}
                              onChange={(e) => set(t.line, 'campaign', e.target.value)}
                            >
                              <option value="">Choose</option>
                              {campaigns.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <select
                              className="a-input"
                              aria-label={'Creator for line ' + t.line}
                              value={p.creator}
                              disabled={!camp}
                              onChange={(e) => set(t.line, 'creator', e.target.value)}
                            >
                              <option value="">{camp ? 'Choose' : 'Campaign first'}</option>
                              {(camp?.creators ?? []).map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <select
                              className="a-input"
                              aria-label={'Placement for line ' + t.line}
                              value={p.placement}
                              onChange={(e) => set(t.line, 'placement', e.target.value)}
                            >
                              <option value="">Choose</option>
                              {PLACEMENT_ORDER.map((k) => (
                                <option key={k} value={k}>
                                  {PLACEMENT_NAME[k]}
                                </option>
                              ))}
                            </select>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="m-card__actions">
            <button type="button" className="a-button -primary" disabled={busy || !assigned.length} onClick={commit}>
              {'Import ' + assigned.length + (assigned.length === 1 ? ' link' : ' links')}
            </button>
          </div>
        </div>
      )}

      {report && (
        <div className="o-csvImport__result">
          <p className="o-settings__body">
            {report.rows +
              ' rows from ' +
              report.from +
              ' to ' +
              report.to +
              ': ' +
              report.matched +
              ' match imported links' +
              (report.unmatched ? ', ' + report.unmatched + ' don’t (they’re kept as unattributed).' : '.')}
          </p>
          <div className="m-card__actions">
            <button type="button" className="a-button -primary" disabled={busy || !report.rows} onClick={commit}>
              Import the figures
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
