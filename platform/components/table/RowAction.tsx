'use client';
/* AIC Creator Platform: a button on a table row that runs a server action with that row's values (deactivate a
   user, remove a teammate, take a creator off a campaign). One asked twice ("confirm") turns into "Yes, <label>"
   with a Cancel beside it on the first press. On success the toast says what happened and the page re-reads its
   data; on a refusal the toast gives the server's message. */
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { send } from '@/lib/actions';
import type { Fields } from '@/lib/actions/types';

export type RowAction = {
  label: string;
  /** only on rows whose column holds one of these values ("Status" = "Active") */
  when?: { col: string; values: string[] };
  /** a server action ('use server'); it gets `fields`, each value taken from the row's column of that name, or
      given as is after "=" ("=true") */
  action: (f: Fields) => Promise<{ ok: true } | { ok: false; error: string }>;
  fields: Record<string, string>;
  /** asked first: what pressing it does, in a sentence */
  confirm?: string;
  /** the toast once done */
  done: string;
  danger?: boolean;
};

export function RowActionButton({ a, values, who }: { a: RowAction; values: Fields; who: string }) {
  const toast = useToast();
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const r = await send(a.action, values);
    setBusy(false);
    setAsking(false);
    toast(r.ok ? a.done : r.error);
    if (r.ok) router.refresh();
  };
  if (asking)
    return (
      <span className="m-table__ask" role="group" aria-label={a.confirm}>
        <span className="m-table__askText">{a.confirm}</span>
        <button type="button" className="a-button -secondary m-table__act" onClick={() => setAsking(false)}>
          Cancel
        </button>
        <button
          type="button"
          className={'a-button m-table__act ' + (a.danger ? '-danger' : '-primary')}
          disabled={busy}
          onClick={run}
        >
          {'Yes, ' + a.label.toLowerCase()}
          <span className="sr-only">{' ' + who}</span>
        </button>
      </span>
    );
  return (
    <button
      type="button"
      className="a-button -secondary m-table__act"
      disabled={busy}
      onClick={() => (a.confirm ? setAsking(true) : run())}
    >
      {a.label}
      <span className="sr-only">{' ' + who}</span>
    </button>
  );
}
