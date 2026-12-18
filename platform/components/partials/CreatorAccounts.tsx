'use client';
/* AIC Creator Platform: Creator > Accounts. A creator signs in with Instagram
   (adds that one account) or with Facebook (adds the Pages they manage and the Instagram accounts linked to them).
   The page lists those logins, then the accounts AIC reads through them, with followers and the last 30 days of
   views and videos. An expired login stops its accounts updating until the creator reconnects. Activity keeps a
   dated record. Connecting goes to /api/meta/connect (consent on Instagram's or Facebook's own page) and comes back
   here with ?meta=<status>; Disconnect is the disconnectMetaLogin action. */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { disconnectMetaLogin } from '@/lib/actions/forms';
import { submit } from '@/lib/actions';
import { Glyph } from '@/components/partials/SocialConnections';
import { useToast } from '@/components/providers/ToastProvider';
import { Dialog, DialogClose, DialogX } from '@/components/ui/Dialog';
import { Icon } from '@/components/ui/Icon';
import { cx } from '@/lib/cx';
import { groups } from '@/lib/format';
import { compact } from '@/lib/media';
import { META_STATUS } from '@/lib/meta-status';
import { ROUTES } from '@/lib/routes';
import type { AccountEvent, CreatorAccounts, CreatorLogin, TrackedAccount } from '@/lib/types';

type Platform = CreatorLogin['platform'];

const CHOICES: { platform: Platform; title: string; text: string }[] = [
  {
    platform: 'Instagram',
    title: 'Instagram',
    text: 'Sign in with Instagram. Adds the account you sign in with. It needs to be a Creator or Business account.',
  },
  {
    platform: 'Facebook',
    title: 'Facebook',
    text: 'Sign in with Facebook. Adds every Page you manage, and the Instagram accounts linked to those Pages.',
  },
];

export function AccountsScreen({ data }: { data: CreatorAccounts }) {
  const toast = useToast();
  /* the page reads its data again by itself while a new account is being read; only what was just disconnected is kept
     out until it does */
  const [gone, setGone] = useState<string[]>([]);
  const logins = data.logins.filter((l) => !gone.includes(l.id));
  const accounts = data.accounts.filter((a) => !gone.includes(a.loginId));
  const [chooser, setChooser] = useState(false);
  const [going, setGoing] = useState<Platform | null>(null);
  const [drop, setDrop] = useState<CreatorLogin | null>(null);

  const expired = logins.filter((l) => l.status === 'expired');
  const followers = accounts.reduce((n, a) => n + a.followers, 0);

  const ways = data.ways ?? ['Instagram', 'Facebook'];
  const choices = CHOICES.filter((c) => ways.includes(c.platform));

  /* the round trip to Instagram or Facebook: consent happens on their page, then the callback brings the creator
     back here with ?meta=<status> */
  const connect = (platform: Platform) => {
    setGoing(platform);
    // a full navigation: /api/meta/connect is a route handler that redirects to Instagram or Facebook, not a page
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign('/api/meta/connect?kind=' + platform.toLowerCase() + '&return=accounts');
  };

  useEffect(() => {
    const url = new URL(window.location.href);
    const status = url.searchParams.get('meta');
    if (!status) return;
    const message = META_STATUS[status];
    if (message) toast(message);
    url.searchParams.delete('meta');
    window.history.replaceState(null, '', url.pathname + url.search);
  }, [toast]);

  const disconnect = async (l: CreatorLogin) => {
    if (!(await submit(disconnectMetaLogin, { id: l.id }))) return;
    setGone((g) => g.concat(l.id));
    setDrop(null);
    toast(l.platform + ' disconnected');
  };

  return (
    <>
      <div className="o-pageHead c-accHead">
        <h1 className="u-title">Accounts</h1>
        <div className="c-accHead__tools">
          <Link className="a-button -secondary -sm" href={ROUTES.creatorAccounts + '?view=activity'}>
            Activity
          </Link>
          {choices.length > 0 && (
            <button type="button" className="a-button -primary -sm" onClick={() => setChooser(true)}>
              <Icon name="i-plus" />
              Connect an account
            </button>
          )}
        </div>
      </div>

      {logins.length === 0 ? (
        <div className="m-banner -warn c-accAlert" role="status">
          <Icon name="i-info" />
          <p className="m-banner__text">
            No accounts connected. AIC can&apos;t count your views until you connect one.
          </p>
        </div>
      ) : (
        expired.map((l) => (
          <div className="m-banner -warn c-accAlert" role="status" key={l.id}>
            <Icon name="i-info" />
            <p className="m-banner__text">
              {'Your ' + l.platform + ' login expired on ' + l.read + '. '}
              {accounts
                .filter((a) => a.loginId === l.id)
                .map((a) => a.name)
                .join(' and ') || 'Its accounts'}
              {' stopped updating.'}
            </p>
            <button type="button" className="a-button -primary -sm" onClick={() => connect(l.platform)}>
              {going === l.platform ? 'Connecting…' : 'Reconnect'}
            </button>
          </div>
        ))
      )}

      <section className="s-list c-logins" aria-labelledby="lg-title">
        <div className="s-list__head">
          <h2 id="lg-title" className="s-list__title">
            Logins <span className="c-count">{logins.length}</span>
          </h2>
        </div>
        {logins.length === 0 ? (
          <p className="c-empty">Connect Instagram or Facebook to start.</p>
        ) : (
          <ul className="c-logins__rows">
            {logins.map((l) => (
              <li className="s-list__row c-login" key={l.id}>
                <span className="c-login__who">
                  <Glyph platform={l.platform} />
                  <span>
                    {l.platform + ' · ' + l.name}
                    <small>
                      {l.status === 'expired'
                        ? 'Expired ' + l.read + '. Connected since ' + l.since
                        : 'Connected since ' + l.since + ', read ' + l.read}
                    </small>
                  </span>
                </span>
                <span className={cx('a-status', l.status === 'expired' ? '-settling' : '-final')}>
                  {l.status === 'expired' ? 'Expired' : 'Connected'}
                </span>
                {l.status === 'expired' ? (
                  <button type="button" className="a-button -primary -sm" onClick={() => connect(l.platform)}>
                    Reconnect<span className="sr-only">{' ' + l.platform}</span>
                  </button>
                ) : (
                  <button type="button" className="a-button -secondary -sm" onClick={() => setDrop(l)}>
                    Disconnect<span className="sr-only">{' ' + l.platform}</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <Tracked accounts={accounts} followers={followers} logins={logins} />

      <p className="c-accNote">
        <Icon name="i-lock" />
        AIC only reads. It never posts, replies or changes anything on your accounts.
      </p>

      <Dialog
        open={chooser}
        onClose={() => !going && setChooser(false)}
        className="m-dialog c-connect"
        aria-labelledby="cc-title"
        initialFocus="native"
      >
        <div className="m-dialog__head">
          <h2 className="m-dialog__title" id="cc-title">
            Connect an account
          </h2>
          <DialogX />
        </div>
        <div className="m-dialog__body">
          <p className="c-connect__lead">You sign in on Instagram or Facebook itself. AIC never sees your password.</p>
          <ul className="c-connect__choices">
            {choices.map((c) => (
              <li key={c.platform}>
                <button
                  type="button"
                  className="c-connect__choice"
                  onClick={() => connect(c.platform)}
                  disabled={going !== null}
                >
                  <Glyph platform={c.platform} />
                  <span>
                    <strong>{going === c.platform ? 'Taking you to ' + c.platform + '…' : c.title}</strong>
                    <small>{c.text}</small>
                  </span>
                  <Icon name="i-chev-right" />
                </button>
              </li>
            ))}
          </ul>
          <p className="c-connect__help">
            Stuck on the Instagram or Facebook sign in? Come back here and try again, or message the AIC team.
          </p>
        </div>
      </Dialog>

      <Dialog
        open={drop !== null}
        onClose={() => setDrop(null)}
        className="m-dialog -confirm"
        aria-labelledby="dc-title"
        initialFocus="native"
      >
        <div className="m-dialog__head">
          <h2 className="m-dialog__title" id="dc-title">
            {'Disconnect ' + (drop?.platform ?? '') + '?'}
          </h2>
          <DialogX />
        </div>
        <div className="m-dialog__body">
          <p>
            {'AIC stops reading ' +
              (accounts
                .filter((a) => a.loginId === drop?.id)
                .map((a) => a.name)
                .join(' and ') || 'its accounts') +
              '. Your links keep working and past figures stay.'}
          </p>
        </div>
        <div className="m-dialog__foot">
          <DialogClose className="a-button -secondary">Cancel</DialogClose>
          <button type="button" className="a-button -primary" onClick={() => drop && void disconnect(drop)}>
            Disconnect
          </button>
        </div>
      </Dialog>
    </>
  );
}

function Tracked({
  accounts,
  followers,
  logins,
}: {
  accounts: TrackedAccount[];
  followers: number;
  logins: CreatorLogin[];
}) {
  const loginOf = (a: TrackedAccount) => logins.find((l) => l.id === a.loginId);
  return (
    <section className="s-list c-tracked" aria-labelledby="tr-title">
      <div className="s-list__head">
        <h2 id="tr-title" className="s-list__title">
          Tracked accounts <span className="c-count">{accounts.length}</span>
        </h2>
        {accounts.length > 0 && <span className="c-tracked__sum">{compact(followers) + ' followers in all'}</span>}
      </div>
      {accounts.length === 0 ? (
        <p className="c-empty">No accounts yet. Connect an account to start.</p>
      ) : (
        <table className="c-tracked__t">
          <thead>
            <tr>
              <th scope="col">Account</th>
              <th scope="col" className="-num">
                Followers
              </th>
              <th scope="col" className="-num">
                Views, last 30 days
              </th>
              <th scope="col" className="-num">
                Videos, last 30 days
              </th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => {
              const l = loginOf(a);
              return (
                <tr key={a.id}>
                  <th scope="row">
                    <span className="c-login__who">
                      <Glyph platform={a.platform} />
                      <span>
                        {a.name}
                        <small>{a.kind + ', through your ' + a.platform + ' login'}</small>
                      </span>
                    </span>
                  </th>
                  <td className="-num" data-label="Followers">
                    {compact(a.followers)}
                  </td>
                  <td className="-num" data-label="Views, last 30 days">
                    {groups(a.views30)}
                  </td>
                  <td className="-num" data-label="Videos, last 30 days">
                    {a.videos30}
                  </td>
                  <td data-label="Status">
                    {a.live ? (
                      <span className="c-live">
                        <i className="a-live" aria-hidden="true" />
                        Updating
                      </span>
                    ) : (
                      <span className="c-stopped">{'Stopped ' + (l?.read ?? '')}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function AccountsActivity({ events }: { events: AccountEvent[] }) {
  return (
    <>
      <nav className="c-back" aria-label="Back">
        <Link href={ROUTES.creatorAccounts} className="a-link">
          <Icon name="i-back" />
          Accounts
        </Link>
      </nav>
      <div className="o-pageHead">
        <h1 className="u-title">Activity</h1>
      </div>
      {events.length === 0 && (
        <p className="c-empty">Nothing yet. Connecting or disconnecting an account shows here.</p>
      )}
      <ol className="s-list c-activity">
        {events.map((e, i) => (
          <li className={cx('s-list__row c-activity__row', '-' + e.tone)} key={i}>
            <span>{e.text}</span>
            <time className="c-activity__when">{e.date}</time>
          </li>
        ))}
      </ol>
      <p className="c-accNote">
        Instagram and Facebook can also end a login or limit a Page on their side. When they do, it&apos;s listed here.
      </p>
    </>
  );
}
