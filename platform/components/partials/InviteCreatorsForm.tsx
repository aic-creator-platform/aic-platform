'use client';
/* AIC Creator Platform: the Invite creators form: choose the campaign (when there are several), search the list,
   pick creators, and the send button counts the picks ("Send 3 invites", then "3 invites sent"). The campaign's
   rates fill the commission fields; changing the campaign refills them. With no default rates they start empty and
   must be filled in: they used to start at 0%, and inviting someone again then replaced their rates with 0%. Picks
   are sent by creator id. With no open
   campaign there is nothing to invite to, so the dialog says so and points to Create campaign instead. */
import { useState, type ReactNode } from 'react';
import { useTableBox } from '@/components/table/TableBox';
import { Img } from '@/components/media/Img';
import { CheckedForm, FieldError, FormConfirm } from '@/components/ui/Form';
import { Icon } from '@/components/ui/Icon';
import { Seg } from '@/components/ui/Seg';
import { InviteLinks } from './InviteLinks';
import { inviteCreators } from '@/lib/actions/forms';
import type { InviteDraft, InviteLink } from '@/lib/types';
import { Dropdown } from '@/components/ui/Dropdown';
import { ROUTES } from '@/lib/routes';
import { MAX_RATE_PCT } from '@/lib/placements';

const initials = (name: string) =>
  name
    .split(' ')
    .map((w) => w[0])
    .join('');

/* the server refuses a rate over 150% too; this says so before sending */
const RATE = { error: 'Use a number from 0 to ' + MAX_RATE_PCT + '.', max: MAX_RATE_PCT };
const RULES = {
  rate_manychat: RATE,
  rate_manychat_growth: RATE,
  rate_facebook_bio_button: RATE,
  rate_link_in_bio: RATE,
};

export function InviteCreatorsForm({
  draft: d,
  head,
  inviteLinks = [],
}: {
  draft: InviteDraft;
  head: ReactNode;
  /** reusable invite links for the campaign */
  inviteLinks?: InviteLink[];
}) {
  const [mode, setMode] = useState<'pick' | 'link'>('pick');
  const [campaignId, setCampaignId] = useState(d.campaignId ?? '');
  const camp = d.campaigns?.find((c) => c.id === campaignId);
  const rates = camp?.rates ?? d.rates;
  const noDefaults = Object.values(rates).every((r) => r === 0);
  const campaignName = camp?.name ?? d.campaign;
  const endsOn = camp?.endsOn ?? d.endsOn;
  const [picked, setPicked] = useState(
    () => new Set(d.candidates.filter((c) => c.picked).map((c) => c.id ?? c.handle)),
  );
  const [q, setQ] = useState('');
  /* opened from a table with creators ticked (admin creators): they come pre-picked */
  const box = useTableBox();
  /* (a tick is kept by the row's place in its table, so the row itself says who it is) */
  const ticked = box ? [...box.selected].map((k) => box.rowOf(k)?.Id ?? '').join('|') : '';
  const [tickedSeen, setTickedSeen] = useState('');
  if (ticked !== tickedSeen) {
    setTickedSeen(ticked);
    const want = new Set(ticked.split('|').filter(Boolean));
    const ids = d.candidates.filter((c) => c.id && want.has(c.id)).map((c) => c.id!);
    if (ids.length) setPicked(new Set(ids));
  }
  const n = picked.size;
  const v = q.trim().toLowerCase();
  if (!d.campaignId) {
    // nothing to invite to yet ("Create link" used to do nothing here)
    return (
      <div>
        {head}
        <div className="m-dialog__body">
          <p>
            There&apos;s no open campaign to invite creators to yet. Create a campaign first, then invite creators to it
            here, by picking them or with an invite link.
          </p>
        </div>
        <div className="m-dialog__foot">
          <a className="a-button -primary" href={ROUTES.adminCampaigns + '#create-campaign'}>
            Create a campaign
          </a>
        </div>
      </div>
    );
  }
  return (
    <CheckedForm rules={RULES} method="dialog">
      {head}
      <div className="m-dialog__body m-inviteMode">
        <Seg
          label="How to invite"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'pick', label: 'Pick creators' },
            { value: 'link', label: 'Invite link' },
          ]}
        />
      </div>
      {mode === 'link' && (
        <div className="m-dialog__body">
          <InviteLinks links={inviteLinks} campaign={campaignName} campaignId={campaignId} rates={rates} />
        </div>
      )}
      <div className="m-dialog__body" hidden={mode !== 'pick'}>
        <input type="hidden" name="campaign" value={campaignId} />
        {d.campaigns && d.campaigns.length > 1 && (
          <div className="a-field">
            <label className="a-field__label" htmlFor="ic-campaign">
              Campaign
            </label>
            <Dropdown
              id="ic-campaign"
              value={campaignId}
              onChange={setCampaignId}
              options={d.campaigns.map((c) => ({ value: c.id, label: c.name + ', ' + c.brand }))}
            />
          </div>
        )}
        <label className="a-field -search -full">
          <span className="sr-only">Search creators</span>
          <Icon name="i-search" />
          <input
            className="a-input"
            type="search"
            placeholder="Search creators"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <ul className="m-pickList">
          {d.candidates.map((c) => {
            const sub = '@' + c.handle + ', ' + c.campaigns.join(', ');
            return (
              <li key={c.id ?? c.handle} hidden={!!v && (c.name + sub).toLowerCase().indexOf(v) < 0}>
                <label className="m-pick">
                  <input
                    className="a-check"
                    type="checkbox"
                    name="creators"
                    value={c.id ?? '@' + c.handle}
                    checked={picked.has(c.id ?? c.handle)}
                    onChange={(e) =>
                      setPicked((s) => {
                        const next = new Set(s);
                        if (e.target.checked) next.add(c.id ?? c.handle);
                        else next.delete(c.id ?? c.handle);
                        return next;
                      })
                    }
                  />
                  {c.photo ? (
                    <Img src={c.photo} alt="" className="a-avatar" sizes="32px" />
                  ) : (
                    <span className="a-initials" aria-hidden="true">
                      {initials(c.name)}
                    </span>
                  )}
                  <span className="m-pick__who">
                    {c.name}
                    <small>{sub}</small>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        <fieldset className="a-field" key={campaignId}>
          <legend className="a-field__label">Commission for this invite</legend>
          <div className="m-fieldRow">
            {(
              [
                ['ic-mc', 'rate_manychat', 'ManyChat', rates.manychat],
                ['ic-mcg', 'rate_manychat_growth', 'ManyChat growth', rates['manychat-growth']],
                ['ic-fb', 'rate_facebook_bio_button', 'Facebook bio button', rates['facebook-bio-button']],
                ['ic-lib', 'rate_link_in_bio', 'Link-in-bio', rates['link-in-bio']],
              ] as const
            ).map(([id, name, label, rate]) => (
              <div className="a-field" key={id}>
                <label className="a-field__help" htmlFor={id}>
                  {label}
                </label>
                <span className="a-field__suffix">
                  <input
                    className="a-input"
                    id={id}
                    name={name}
                    type="text"
                    inputMode="decimal"
                    defaultValue={noDefaults ? '' : String(rate)}
                    aria-describedby={id + '-err'}
                  />
                  <span aria-hidden="true">%</span>
                </span>
                <FieldError name={name} id={id + '-err'} />
              </div>
            ))}
          </div>
          {noDefaults && (
            <p className="a-field__help -warn" role="note">
              No default rates are set for this campaign, so enter them here. 0 means no commission on that link. To
              have these filled in for you, set the defaults in Commission rules.
            </p>
          )}
        </fieldset>
        <div className="a-field">
          <label className="a-field__label" htmlFor="ic-ret">
            Monthly retainer <span className="a-field__tag">Optional</span>
          </label>
          <input
            className="a-input"
            id="ic-ret"
            name="monthly_retainer"
            type="text"
            inputMode="decimal"
            aria-describedby="ic-ret-help"
          />
          <p className="a-field__help" id="ic-ret-help">
            Added to each monthly statement on top of commission.
          </p>
        </div>
        <div className="a-field">
          <label className="a-field__label" htmlFor="ic-msg">
            Message <span className="a-field__tag">Optional</span>
          </label>
          <textarea
            key={campaignId}
            className="a-input"
            id="ic-msg"
            name="message"
            maxLength={500}
            aria-describedby="ic-msg-help"
            defaultValue={
              (/^no end date$/i.test(endsOn) ? campaignName + ' is open now' : campaignName + ' runs to ' + endsOn) +
              ". We'd love to have you on it."
            }
          />
          <p className="a-field__help" id="ic-msg-help">
            Shown on their invite page.
          </p>
        </div>
      </div>
      <div className="m-dialog__foot" hidden={mode !== 'pick'}>
        <FormConfirm className="a-button -primary" dialog="invite-creators" action={inviteCreators} disabled={n === 0}>
          {'Send ' + n + (n === 1 ? ' invite' : ' invites')}
        </FormConfirm>
      </div>
    </CheckedForm>
  );
}
