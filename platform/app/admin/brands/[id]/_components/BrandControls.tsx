'use client';
/* AIC Creator Platform: the AIC team's controls on a brand's page: rename it (name and two-letter tile), and archive
   it (asked twice: its sync and report emails stop, no new links are made, its figures stay) or restore it. */
import { useState, type FormEvent } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { fieldsOf, submit } from '@/lib/actions';
import { setBrandArchived, updateBrand } from '@/lib/actions/forms';

export function BrandControls({
  id,
  name,
  initials,
  archived,
}: {
  id: string;
  name: string;
  initials: string;
  archived: boolean;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const ok = await submit(updateBrand, fieldsOf(e.currentTarget));
    setBusy(false);
    if (ok) {
      setEditing(false);
      toast('Saved.');
    }
  }

  async function archive(next: boolean) {
    setBusy(true);
    const ok = await submit(setBrandArchived, { brand: id, archived: String(next) });
    setBusy(false);
    setAsking(false);
    if (ok) toast(next ? 'Archived. Its sync and report emails have stopped.' : 'Restored.');
  }

  return (
    <div className="m-brandControls">
      <div className="m-card__actions">
        <button
          type="button"
          className="a-button -secondary"
          onClick={() => setEditing((x) => !x)}
          aria-expanded={editing}
        >
          Edit brand
        </button>
        {archived ? (
          <button type="button" className="a-button -secondary" disabled={busy} onClick={() => archive(false)}>
            Restore brand
          </button>
        ) : (
          <button type="button" className="a-button -danger" disabled={busy} onClick={() => setAsking(true)}>
            Archive brand
          </button>
        )}
      </div>
      {asking && (
        <div
          className="m-card m-brandControls__ask"
          role="alertdialog"
          aria-labelledby="ba-title"
          aria-describedby="ba-body"
        >
          <p className="o-settings__title" id="ba-title">
            {'Archive ' + name + '?'}
          </p>
          <p className="o-settings__body" id="ba-body">
            Its Amazon sync and report emails stop and no new links are made. Its figures, statements and links are
            kept, and you can restore it from Brands, Archived brands.
          </p>
          <div className="m-card__actions">
            <button type="button" className="a-button -secondary" onClick={() => setAsking(false)}>
              Keep it
            </button>
            <button type="button" className="a-button -danger" disabled={busy} onClick={() => archive(true)}>
              Archive brand
            </button>
          </div>
        </div>
      )}
      {editing && (
        <form className="m-card" noValidate onSubmit={save} aria-label={'Edit ' + name}>
          <input type="hidden" name="brand" value={id} />
          <div className="m-fieldRow">
            <div className="a-field">
              <label className="a-field__label" htmlFor="be-name">
                Brand name
              </label>
              <input className="a-input" id="be-name" name="brand_name" type="text" defaultValue={name} required />
            </div>
            <div className="a-field">
              <label className="a-field__label" htmlFor="be-initials">
                Initials
              </label>
              <input
                className="a-input"
                id="be-initials"
                name="initials"
                type="text"
                maxLength={2}
                defaultValue={initials}
                aria-describedby="be-initials-help"
              />
              <p className="a-field__help" id="be-initials-help">
                Two letters for the brand&apos;s tile.
              </p>
            </div>
          </div>
          <div className="m-card__actions">
            <button type="button" className="a-button -secondary" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="submit" className="a-button -primary" disabled={busy}>
              Save
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
