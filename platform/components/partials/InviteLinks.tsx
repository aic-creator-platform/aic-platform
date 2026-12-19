'use client';
/* AIC Creator Platform: reusable invite links in the Invite creators dialog. One link lets many
   creators join on the same terms until its usage cap or expiry; the list shows "4 of 25 used", the expiry, Copy
   and Revoke. Sits inside the dialog's form, so its controls are plain buttons, never a nested form. The list is the
   chosen campaign's links from the server; Create and Revoke are saved there (lib/server/invite-links.ts). A link
   pays the campaign's rates, plus an optional monthly retainer of any amount. */
import { useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { CopyButton } from '@/components/ui/CopyButton';
import { Icon } from '@/components/ui/Icon';
import { send, submit } from '@/lib/actions';
import { createInviteLink, listInviteLinksFor, revokeInviteLink } from '@/lib/actions/forms';
import { MONTHS } from '@/lib/format';
import type { InviteLink, PlacementKind } from '@/lib/types';
import { Dropdown } from '@/components/ui/Dropdown';

const noop = () => () => {};

/** "in N days" as YYYY-MM-DD and "Dec 18" */
function daysAhead(n: number): [string, string] {
  const d = new Date(Date.now() + n * 86_400_000);
  return [d.toISOString().slice(0, 10), MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate()];
}

export function InviteLinks({
  links: initial,
  campaign,
  campaignId,
  rates,
}: {
  links: InviteLink[];
  campaign: string;
  campaignId?: string;
  rates: Record<PlacementKind, number>;
}) {
  const toast = useToast();
  const uid = useId();
  const [links, setLinks] = useState(initial);
  const [cap, setCap] = useState('25');
  const expiry = useMemo(() => [7, 14, 30].map((n) => [n, ...daysAhead(n)] as const), []);
  const [expires, setExpires] = useState(expiry[1][1]);

  // the chosen campaign's links, from the server
  useEffect(() => {
    if (!campaignId) return;
    let live = true;
    void send(listInviteLinksFor, { campaign: campaignId }).then((a) => live && a.ok && setLinks(a.links));
    return () => {
      live = false;
    };
  }, [campaignId]);
  const base =
    'ManyChat ' +
    rates.manychat +
    '%, ManyChat growth ' +
    rates['manychat-growth'] +
    '%, link-in-bio ' +
    rates['link-in-bio'] +
    '%, Facebook bio button ' +
    rates['facebook-bio-button'] +
    '%';
  const [retainer, setRetainer] = useState('');
  const [retainerError, setRetainerError] = useState('');
  const origin = useSyncExternalStore(
    noop,
    () => window.location.origin,
    () => '',
  );

  const create = async () => {
    if (!campaignId) {
      toast('Create a campaign first: an invite link joins creators to one.');
      return;
    }
    const amount = retainer.trim().replace(/[$,\s]/g, '');
    if (amount && !/^\d{1,7}(\.\d{1,2})?$/.test(amount)) {
      setRetainerError('Enter an amount like 250 or 99.50, or leave it empty.');
      document.getElementById(uid + 'ret')?.focus();
      return;
    }
    setRetainerError('');
    const perMonth = amount && Number(amount) > 0 ? amount : '';
    const a = await send(createInviteLink, {
      campaign: campaignId,
      cap: String(Math.max(1, Math.min(500, Math.round(Number(cap) || 0)))),
      expires,
      template: base + (perMonth ? ', plus $' + perMonth + ' a month' : ''),
      rate_manychat: String(rates.manychat),
      rate_manychat_growth: String(rates['manychat-growth']),
      rate_link_in_bio: String(rates['link-in-bio']),
      rate_facebook_bio_button: String(rates['facebook-bio-button']),
      retainer: perMonth,
    });
    if (!a.ok) {
      toast(a.error);
      return;
    }
    setLinks((ls) => [a.link, ...ls]);
    toast('Invite link created');
  };

  return (
    <div className="m-inviteLinks">
      <p className="a-field__help">
        {'One link for many creators. Anyone with it can join ' +
          campaign +
          ' on these terms until it is used up, expires or you revoke it.'}
      </p>
      {Object.values(rates).every((r) => r === 0) && (
        <p className="a-field__help -warn" role="note">
          No default rates are set for this campaign, so a link would pay 0% on sales. Set the defaults in Commission
          rules first; without them a link needs a monthly retainer.
        </p>
      )}
      <div className="m-inviteLinks__new">
        <div className="a-field">
          <label className="a-field__label" htmlFor={uid + 'cap'}>
            Usage cap
          </label>
          <input
            className="a-input"
            id={uid + 'cap'}
            type="text"
            inputMode="numeric"
            value={cap}
            onChange={(e) => setCap(e.target.value.replace(/\D/g, ''))}
          />
        </div>
        <div className="a-field">
          <label className="a-field__label" htmlFor={uid + 'exp'}>
            Expires
          </label>
          <Dropdown
            id={uid + 'exp'}
            value={expires}
            onChange={setExpires}
            options={expiry.map(([n, iso, label]) => ({ value: iso, label: 'In ' + n + ' days, ' + label }))}
          />
        </div>
        <div className="a-field m-inviteLinks__tpl">
          <label className="a-field__label" htmlFor={uid + 'ret'}>
            Monthly retainer <span className="a-field__tag">Optional</span>
          </label>
          <span className="a-field__prefix">
            <span aria-hidden="true">$</span>
            <input
              className="a-input"
              id={uid + 'ret'}
              type="text"
              inputMode="decimal"
              value={retainer}
              onChange={(e) => setRetainer(e.target.value)}
              aria-invalid={retainerError ? 'true' : 'false'}
              aria-describedby={uid + 'ret-err ' + uid + 'ret-help'}
            />
          </span>
          <p className="a-field__error" id={uid + 'ret-err'}>
            {retainerError}
          </p>
          <p className="a-field__help" id={uid + 'ret-help'}>
            {'Commission: the campaign’s rates (' + base + ').'}
          </p>
        </div>
        <button type="button" className="a-button -primary m-inviteLinks__create" onClick={create}>
          <Icon name="i-plus" />
          Create link
        </button>
      </div>
      <ul className="m-inviteLinks__list" aria-label="Invite links">
        {links.map((l) => {
          const full = origin + l.url;
          const left = l.cap - l.used;
          return (
            <li key={l.id} className={'m-inviteLinks__row' + (l.revoked ? ' is-revoked' : '')}>
              <div className="m-inviteLinks__main">
                <p className="m-inviteLinks__url" title={full}>
                  {full.replace(/^https?:\/\//, '')}
                </p>
                <p className="m-inviteLinks__meta">
                  <span className="m-inviteLinks__used">
                    <span
                      className="m-inviteLinks__bar"
                      style={{ width: Math.round((l.used / l.cap) * 100) + '%' }}
                      aria-hidden="true"
                    />
                  </span>
                  <span>{l.used + ' of ' + l.cap + ' used'}</span>
                  <span>{l.revoked ? 'Revoked' : 'Expires ' + l.expiresOn}</span>
                </p>
                <p className="m-inviteLinks__tplLine">{l.template}</p>
              </div>
              {l.revoked ? (
                <span className="a-status -neutral">Revoked</span>
              ) : (
                <span className="m-inviteLinks__acts">
                  <CopyButton className="a-button -secondary -sm" text={full} name={'Invite'} disabled={left <= 0}>
                    {(copied) => (
                      <>
                        <span>{copied ? 'Copied' : 'Copy'}</span>
                        <span className="sr-only">{' invite link, ' + l.used + ' of ' + l.cap + ' used'}</span>
                      </>
                    )}
                  </CopyButton>
                  <button
                    type="button"
                    className="a-button -secondary -sm m-inviteLinks__revoke"
                    onClick={async () => {
                      if (!(await submit(revokeInviteLink, { id: l.id }))) return;
                      setLinks((ls) => ls.map((x) => (x.id === l.id ? { ...x, revoked: true } : x)));
                      toast('Invite link revoked');
                    }}
                  >
                    Revoke
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
