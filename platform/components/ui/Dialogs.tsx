'use client';
/* AIC Creator Platform: a screen's dialogs, opened from buttons anywhere on it.

   <Dialogs> holds which dialog is open (and what it is about: the key a Revoke button belongs to) and which
   confirmations went through, so the rest of the screen can follow them (the connection pill says Not connected,
   a revoked key's row leaves). A hash that names a dialog opens it (the switcher's "Add brand" lands on
   /admin/brands#add-brand). The dialog markup itself stays where the page puts it. */
import { useOnce } from '@/lib/hooks/useOnce';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react';
import { submit } from '@/lib/actions';
import type { Answer, Fields } from '@/lib/actions/forms';
import { useToast } from '@/components/providers/ToastProvider';
import { Dialog, type DialogProps } from './Dialog';

/* `native`: the browser's own first focus (a dialog opened by the hash, or chained from another) */
type Open = { id: string; subject?: string; native?: boolean };
type Ctx = {
  open: Open | null;
  show: (id: string, subject?: string, native?: boolean) => void;
  close: () => void;
  done: Open[];
  markDone: (id: string, subject?: string) => void;
};

const DialogsContext = createContext<Ctx | null>(null);

export function Dialogs({ ids = [], children }: { ids?: string[]; children: ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);
  const [done, setDone] = useState<Open[]>([]);
  useEffect(() => {
    const h = window.location.hash.slice(1);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the hash is read once, after hydration
    if (h && ids.includes(h)) setOpen({ id: h, native: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);
  const value = useMemo<Ctx>(
    () => ({
      open,
      show: (id, subject, native) => setOpen({ id, subject, native }),
      close: () => setOpen(null),
      done,
      markDone: (id, subject) => setDone((d) => d.concat({ id, subject })),
    }),
    [open, done],
  );
  return <DialogsContext.Provider value={value}>{children}</DialogsContext.Provider>;
}

export function useDialogs(): Ctx {
  const c = useContext(DialogsContext);
  if (!c) throw new Error('dialog parts go inside <Dialogs>');
  return c;
}

/** whether a dialog's confirmation went through (for one subject, when given) */
export function useDialogDone(id: string, subject?: string): boolean {
  const { done } = useDialogs();
  return done.some((d) => d.id === id && (subject === undefined || d.subject === subject));
}

export function DialogOpen({
  dialog,
  subject,
  children,
  ...rest
}: ComponentPropsWithoutRef<'button'> & { dialog: string; subject?: string }) {
  const { show } = useDialogs();
  return (
    <button type="button" {...rest} onClick={() => show(dialog, subject)}>
      {children}
    </button>
  );
}

/** a native modal dialog of the screen, open while <Dialogs> says so */
export function ModalDialog({ id, children, ...rest }: Omit<DialogProps, 'open' | 'onClose'> & { id: string }) {
  const { open, close } = useDialogs();
  const mine = open?.id === id;
  return (
    <Dialog
      {...rest}
      id={id}
      open={mine}
      onClose={close}
      initialFocus={mine && open?.native ? 'native' : rest.initialFocus}
    >
      {children}
    </Dialog>
  );
}

/** a dialog button that only confirms: sends its action, closes, shows its toast, and may open the next dialog */
export function DialogConfirm({
  dialog,
  action,
  toast: message,
  then,
  fields,
  children,
  ...rest
}: Omit<ComponentPropsWithoutRef<'button'>, 'onClick'> & {
  dialog: string;
  action?: (f: Fields) => Promise<Answer>;
  toast?: string;
  then?: string;
  /** fixed fields sent with the action (the brand a Disconnect belongs to) */
  fields?: Fields;
}) {
  const { open, show, close, markDone } = useDialogs();
  const toast = useToast();
  const [busy, once] = useOnce();
  const confirm = useCallback(async () => {
    const subject = open?.subject;
    // the dialog's subject (the key a Revoke button belongs to) goes to the server as `id`
    if (action && !(await submit(action, { ...fields, ...(subject ? { id: subject } : {}) }))) return;
    close();
    if (message) toast(message);
    markDone(dialog, subject);
    if (then) show(then, undefined, true);
  }, [action, close, dialog, fields, markDone, message, open?.subject, show, then, toast]);
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} onClick={() => void once(confirm)}>
      {children}
    </button>
  );
}
