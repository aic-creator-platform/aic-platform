'use client';
/* AIC Creator Platform: one press, one send. `run` does the work unless the last press is still being worked on, so a
   double click never adds two brands or sends two invites; `busy` is for the button's disabled state. */
import { useCallback, useRef, useState } from 'react';

export function useOnce(): [boolean, (work: () => Promise<unknown>) => Promise<void>] {
  const going = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (work: () => Promise<unknown>) => {
    if (going.current) return;
    going.current = true;
    setBusy(true);
    try {
      await work();
    } finally {
      going.current = false;
      setBusy(false);
    }
  }, []);
  return [busy, run];
}
