'use client';
/* AIC Creator Platform: who gets the email reports. "Add a recipient" opens a one-field form; Save adds the row
   once addReportRecipient answers OK. Each row's Remove takes that email off the reports once
   removeReportRecipient answers OK. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { DataTable } from '@/components/table/DataTable';
import { TableBox, useTableBox } from '@/components/table/TableBox';
import { fieldsOf, submit } from '@/lib/actions';
import { addReportRecipient, removeReportRecipient } from '@/lib/actions/forms';
import { useFormCheck } from '@/lib/hooks/useFormCheck';
import type { TableData } from '@/lib/types';

const RULES = { email: { error: 'Enter an email we can reply to.' } };

/** a row's Remove: sends the removal, then drops the row */
function RemoveRecipient({ brandId, onRemoved }: { brandId: string; onRemoved: (email: string) => void }) {
  const box = useTableBox();
  const toast = useToast();
  const action = box?.action?.label === 'Remove' ? box.action : null;
  useEffect(() => {
    if (!action || !box) return;
    const email = (action.row.Email ?? '').trim();
    box.setAction(null);
    if (!email) return;
    void submit(removeReportRecipient, { email, brand_id: brandId }).then((ok) => {
      if (!ok) return;
      onRemoved(email.toLowerCase());
      toast('Removed');
    });
  }, [action, box, brandId, onRemoved, toast]);
  return null;
}

export function Recipients({ data, brandId }: { data: TableData; brandId: string }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const form = useFormCheck(RULES);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = e.currentTarget;
    if (!form.check(f) || !(await submit(addReportRecipient, { ...fieldsOf(f), brand_id: brandId }))) return;
    const email = input.current!.value.trim().toLowerCase();
    setAdded((a) => a.concat(email));
    setRemoved((r) => r.filter((x) => x !== email));
    f.reset();
    toast('Saved');
  }

  const name = data.head.indexOf('Name');
  const email = data.head.indexOf('Email');
  const rows = data.rows
    .concat(added.map((a) => data.head.map((_h, i) => (i === name || i === email ? a : ''))))
    .filter((r) => !removed.includes((r[email] ?? '').trim().toLowerCase()));
  return (
    <>
      <div className="u-sectionHead -small">
        <h3>Who gets them</h3>
        <button
          className="a-link m-linkBtn"
          type="button"
          aria-expanded={open ? 'true' : 'false'}
          aria-controls="add-recipient"
          onClick={() => {
            setOpen(!open);
            if (!open) window.requestAnimationFrame(() => input.current?.focus());
          }}
        >
          Add a recipient
        </button>
      </div>
      <TableBox>
        <DataTable
          data={{ head: data.head, rows }}
          portraits={{}}
          weeks={[]}
          label="Who gets them"
          avatar="initials"
          cols="Name:person|Email:meta"
          action="Remove"
          empty="No one gets the reports yet. Add a recipient."
        />
        <RemoveRecipient brandId={brandId} onRemoved={(e) => setRemoved((r) => r.concat(e))} />
      </TableBox>
      <form className="m-inlineAdd" id="add-recipient" hidden={!open} noValidate onSubmit={save} onInput={form.onInput}>
        <div className="a-field">
          <label className="a-field__label" htmlFor="rc-email">
            Email
          </label>
          <input
            ref={input}
            className="a-input"
            id="rc-email"
            name="email"
            type="email"
            autoComplete="email"
            aria-invalid={form.invalid('email')}
            aria-describedby="rc-email-err"
          />
          <p className="a-field__error" id="rc-email-err">
            {form.error('email')}
          </p>
        </div>
        <button className="a-button -primary" type="submit">
          Save
        </button>
      </form>
    </>
  );
}
