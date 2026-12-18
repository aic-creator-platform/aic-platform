'use client';
/* AIC Creator Platform: a card's Save button (sync alerts, settings sections): sends the card's fields through its
   action, then "Saved" in the toast. The fields are the card's own, read from it at save. */
import type { ComponentPropsWithoutRef } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { submit } from '@/lib/actions';
import { useOnce } from '@/lib/hooks/useOnce';
import type { Answer, Fields } from '@/lib/actions/forms';

export function SaveButton({
  action,
  fields,
  children,
  ...rest
}: Omit<ComponentPropsWithoutRef<'button'>, 'onClick'> & {
  action: (f: Fields) => Promise<Answer>;
  /** the fields to send, read when Save is pressed */
  fields?: () => Fields;
}) {
  const toast = useToast();
  const [busy, once] = useOnce();
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || busy}
      onClick={() => void once(async () => (await submit(action, fields?.())) && toast('Saved'))}
    >
      {children}
    </button>
  );
}
