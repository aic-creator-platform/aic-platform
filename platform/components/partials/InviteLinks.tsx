'use client';
/* AIC Creator Platform: reusable invite links in the Invite creators dialog. One link lets many
   creators join on the same terms until its usage cap or expiry; the list shows "4 of 25 used", the expiry, Copy
   and Revoke. Sits inside the dialog's form, so its controls are plain buttons, never a nested form. The list is the
   chosen campaign's links from the server; Create and Revoke are saved there (lib/server/invite-links.ts). */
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
  const base = rates.manychat + '%, ' + rates['link-in-bio'] + '%, ' + rates['facebook-bio-button'] + '%';
  const templates: [string, number | undefined][] = [
    ['Standard: ' + base, undefined],
    ['With retainer: ' + base + ', $250 a month', 250],
  ];
  const [tpl, setTpl] = useState(0);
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
    const a = await send(createInviteLink, {
      campaign: campaignId,
      cap: String(Math.max(1, Math.min(500, Math.round(Number(cap) || 0)))),
      expires,
      template: templates[tpl][0],
      rate_manychat: String(rates.manychat),
      rate_link_in_bio: String(rates['link-in-bio']),
      rate_facebook_bio_button: String(rates['facebook-bio-button']),
      retainer: templates[tpl][1] ? String(templates[tpl][1]) : '',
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
          <label className="a-field__label" htmlFor={uid + 'tpl'}>
            Commission template
          </label>
          <Dropdown
            id={uid + 'tpl'}
            value={String(tpl)}
            onChange={(v) => setTpl(Number(v))}
            options={templates.map(([l], i) => ({ value: String(i), label: l }))}
          />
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
