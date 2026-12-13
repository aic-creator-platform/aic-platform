'use client';
/* AIC Creator Platform: the weekly or monthly report email switch on Reports. Saves as soon as it's flipped; if the
   save fails, the switch goes back and the error shows in the toast. */
import { useState, type ReactNode } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { submit } from '@/lib/actions';
import { setReportSchedule } from '@/lib/actions/forms';

export function ReportSwitch({
  report,
  defaultChecked,
  children,
}: {
  report: 'weekly' | 'monthly';
  defaultChecked: boolean;
  children: ReactNode;
}) {
  const toast = useToast();
  const [on, setOn] = useState(defaultChecked);
  const [busy, setBusy] = useState(false);
  return (
    <label className="a-switch">
      <input
        type="checkbox"
        role="switch"
        checked={on}
        disabled={busy}
        onChange={async (e) => {
          const next = e.currentTarget.checked;
          setOn(next);
          setBusy(true);
          const ok = await submit(setReportSchedule, { report, on: String(next) });
          setBusy(false);
          if (ok) toast('Saved');
          else setOn(!next);
        }}
      />
      {children}
    </label>
  );
}
