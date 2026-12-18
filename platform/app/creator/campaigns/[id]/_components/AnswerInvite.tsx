'use client';
/* AIC Creator Platform: accept or decline an open campaign invite from the campaign's page (no need to find the
   email). Accepting makes the links; the page then shows them. Declining asks first. */
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { submit } from '@/lib/actions';
import { answerInvite } from '@/lib/actions/forms';
import { ROUTES } from '@/lib/routes';

export function AnswerInvite({ campaignId, campaign }: { campaignId: string; campaign: string }) {
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const go = async (answer: 'accept' | 'decline') => {
    setBusy(true);
    const ok = await submit(answerInvite, { campaign: campaignId, answer });
    setBusy(false);
    if (!ok) return;
    toast(answer === 'accept' ? 'You’ve joined ' + campaign + '. Your links are being made.' : 'Invite declined.');
    // a declined campaign has no page of its own any more
    if (answer === 'decline') router.push(ROUTES.creatorCampaigns);
    router.refresh();
  };
  return (
    <div className="m-card__actions">
      {asking ? (
        <>
          <span className="u-note">Decline this invite? You won&apos;t get links for this campaign.</span>
          <button type="button" className="a-button -secondary" onClick={() => setAsking(false)}>
            Keep it
          </button>
          <button type="button" className="a-button -danger" disabled={busy} onClick={() => go('decline')}>
            Decline
          </button>
        </>
      ) : (
        <>
          <button type="button" className="a-button -primary" disabled={busy} onClick={() => go('accept')}>
            Accept the invite
          </button>
          <button type="button" className="a-button -secondary" disabled={busy} onClick={() => setAsking(true)}>
            Decline
          </button>
        </>
      )}
    </div>
  );
}
