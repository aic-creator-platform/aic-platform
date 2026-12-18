'use client';
/* AIC Creator Platform: the weekly or monthly report email switch on Reports. Saves as soon as it's flipped; if the
   save fails, the switch goes back and the error shows in the toast. `brandId`: the admin's Reports table, one
   switch per brand. */
import { useState, type ReactNode } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { submit } from '@/lib/actions';
import { setReportSchedule } from '@/lib/actions/forms';

export function ReportSwitch({
  report,
  defaultChecked,
  brandId,
  children,
}: {
  report: 'weekly' | 'monthly';
  defaultChecked: boolean;
  brandId?: string;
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
          const ok = await submit(setReportSchedule, {
            report,
            on: String(next),
            ...(brandId ? { brand_id: brandId } : {}),
          });
          setBusy(false);
          if (ok) toast('Saved');
          else setOn(!next);
        }}
      />
      {children}
    </label>
  );
}
