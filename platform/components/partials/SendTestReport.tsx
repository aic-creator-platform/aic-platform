'use client';
/* AIC Creator Platform: "Email me a test" for the report emails: the brand's latest weekly or monthly report, sent
   to the signed-in person's own address (lib/actions/brand.ts sendTestReport). `brandId`: an admin's choice of
   brand; left out, the brand being viewed. */
import { useState } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { send } from '@/lib/actions';
import { sendTestReport } from '@/lib/actions/forms';

export function SendTestReport({
  report,
  brandId,
  className = 'a-button -secondary',
  children,
}: {
  report: 'weekly' | 'monthly';
  brandId?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const a = await send(sendTestReport, { report, ...(brandId ? { brand_id: brandId } : {}) });
        setBusy(false);
        toast(a.ok ? 'Test sent. It reaches your inbox in a minute or two.' : a.error);
      }}
    >
      {busy ? 'Sending…' : children}
    </button>
  );
}
