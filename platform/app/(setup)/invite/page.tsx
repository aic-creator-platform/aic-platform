import type { Metadata } from 'next';
import { Img } from '@/components/media/Img';
import { Icon } from '@/components/ui/Icon';
import { StepButton, StepView, Steps } from '@/components/ui/Steps';
import { acceptInvite, joinCampaignByLink } from '@/lib/actions/forms';
import { getCampaignInviteView, getInviteLinkView } from '@/lib/data/invites';
import { Money } from '@/components/ui/Money';
import { PLACEMENT_ICON, PLACEMENT_NAME } from '@/lib/placements';
import { ROUTES } from '@/lib/routes';
import type { PlacementKind } from '@/lib/types';

/* The invite email's link carries ?t=<token>: one creator's invite to one campaign, with the terms offered to them.
   Without a valid token the card says the invite is no longer open. What the button does depends on who is
   looking (lib/data/invites.ts getCampaignInviteView). */
export const metadata: Metadata = {
  title: 'Your campaign invite: AIC',
  description: 'Accept to get your tracking links for ManyChat, your Facebook bio button and link-in-bio.',
  robots: { index: false },
};

const ORDER: PlacementKind[] = ['manychat', 'manychat-growth', 'link-in-bio', 'facebook-bio-button'];

export default async function Page({ searchParams }: { searchParams: Promise<{ t?: string; l?: string }> }) {
  const q = await searchParams;
  // ?t= is one creator's invite; ?l= is a reusable invite link
  const view = q.l ? await getInviteLinkView(q.l) : await getCampaignInviteView(q.t);
  if (!view) return <ClosedInvite />;
  const { inv, brief, mode, token } = view;
  const isLink = view.kind === 'link';
  const back = (isLink ? '/invite?l=' : '/invite?t=') + encodeURIComponent(token);
  return (
    <main className="o-appMain -bare" id="main" tabIndex={-1}>
      <div className="t-invite u-onNavy">
        <div className="o-invite">
          <article className="m-inviteCard u-onLight" id={inv.campaignId} aria-labelledby="inv-title">
            <Steps initial="invite" fromUrl={[{ param: 'closed', step: 'closed' }]}>
              <StepView step="invite">
                <Img
                  src={inv.product}
                  alt={inv.productAlt}
                  className="m-inviteCard__photo"
                  sizes="(max-width: 640px) 100vw, 560px"
                />
                <div className="m-inviteCard__body">
                  {inv.forName && <p className="m-inviteCard__for">{'For ' + inv.forName + ', @' + inv.forHandle}</p>}
                  <p className="m-inviteCard__brand">{inv.brand}</p>
                  <h1 className="m-inviteCard__title" id="inv-title">
                    {inv.campaign}
                  </h1>
                  <p className="m-inviteCard__text">
                    {inv.brand +
                      ' would like you on their ' +
                      inv.campaign +
                      ' campaign. Accept, and you get a tracking link for each placement you use.'}
                  </p>
                  {view.message && <p className="m-inviteCard__text">{'“' + view.message + '”'}</p>}
                  {brief && (
                    <>
                      <dl className="m-inviteFacts">
                        <div>
                          <dt>Dates</dt>
                          <dd>{brief.startsOn + ' to ' + brief.endsOn}</dd>
                        </div>
                        <div>
                          <dt>Product</dt>
                          <dd>{brief.product.name}</dd>
                        </div>
                      </dl>
                      <p className="m-inviteCard__sub">The brief</p>
                      <p className="m-inviteCard__text">{brief.brief}</p>
                      <p className="m-inviteCard__sub">What to post</p>
                      <ul className="m-inviteList">
                        {brief.deliverables.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  <p className="m-inviteCard__sub">Your commission</p>
                  <dl className="m-inviteCard__rates">
                    {ORDER.map((k) => (
                      <div key={k}>
                        <dt>
                          <span className="a-iconTile -sm">
                            <Icon name={PLACEMENT_ICON[k]} />
                          </span>
                          {PLACEMENT_NAME[k]}
                        </dt>
                        <dd>{inv.rates[k] + '%'}</dd>
                      </div>
                    ))}
                  </dl>
                  <dl className="m-inviteCard__rates m-inviteRetainer">
                    <div>
                      <dt>Monthly retainer</dt>
                      <dd>{brief?.retainer ? <Money v={brief.retainer} /> : 'None'}</dd>
                    </div>
                  </dl>
                  <p className="u-note">
                    {'A share of the sales each link brings in' +
                      (brief?.retainer ? ', plus the retainer each month.' : '.')}
                  </p>
                  <p className="u-note m-inviteCard__note">
                    Attribution data uses a 14 day window, so sales figures keep updating for two weeks after each
                    click.
                  </p>
                </div>
                <div className="m-inviteCard__acts">
                  {/* a signed-in creator finds the invite again on Home; anyone else goes back to the start */}
                  <a className="a-button -secondary" href={mode === 'accept' ? '/creator' : '/'}>
                    Not now
                  </a>
                  {mode === 'accept' && (
                    <StepButton
                      className="a-button -primary"
                      next="accepted"
                      action={isLink ? joinCampaignByLink : acceptInvite}
                      fields={isLink ? { l: token } : { t: token }}
                    >
                      {isLink ? 'Join campaign' : 'Accept invite'}
                    </StepButton>
                  )}
                  {mode === 'sign-in' && (
                    <a className="a-button -primary" href={ROUTES.signIn + '?next=' + encodeURIComponent(back)}>
                      {isLink ? 'Sign in to join' : 'Sign in to accept'}
                    </a>
                  )}
                  {mode === 'sign-in' && isLink && (
                    <a className="a-link" href="/apply">
                      New to AIC? Apply as a creator
                    </a>
                  )}
                  {mode === 'create' && (
                    <a className="a-button -primary" href={'/onboarding/creator?t=' + encodeURIComponent(token)}>
                      Create your account
                    </a>
                  )}
                  {mode === 'other-account' && (
                    <a className="a-button -primary" href={'/sign-out?next=' + encodeURIComponent(back)}>
                      Sign out to accept
                    </a>
                  )}
                </div>
              </StepView>
              <StepView className="m-inviteCard__body" step="accepted">
                <h2 className="m-inviteCard__title" tabIndex={-1}>
                  You&apos;re in
                </h2>
                <p className="m-inviteCard__text">
                  {'You’ve joined ' +
                    inv.campaign +
                    '. Your links are being made and show on your Links page in a few minutes.'}
                </p>
                <a className="a-button -primary" href={ROUTES.creatorLinks}>
                  See your links
                  <Icon name="i-arrow" className="a-svg a-button__arrow" />
                </a>
              </StepView>
              <StepView className="m-inviteCard__body" step="closed">
                <h2 className="m-inviteCard__title" tabIndex={-1}>
                  This invite is no longer open
                </h2>
                <p className="m-inviteCard__text">
                  It may have been accepted already, or withdrawn. Sign in to see your campaigns.
                </p>
                <a className="a-button -primary" href="/sign-in">
                  Sign in
                </a>
              </StepView>
            </Steps>
          </article>
        </div>
      </div>
    </main>
  );
}

function ClosedInvite() {
  return (
    <main className="o-appMain -bare" id="main" tabIndex={-1}>
      <div className="t-invite u-onNavy">
        <div className="o-invite">
          <article className="m-inviteCard u-onLight" aria-labelledby="inv-closed">
            <div className="m-inviteCard__body">
              <h1 className="m-inviteCard__title" id="inv-closed">
                This invite is no longer open
              </h1>
              <p className="m-inviteCard__text">
                It may have been accepted already, or withdrawn. Sign in to see your campaigns.
              </p>
              <a className="a-button -primary" href={ROUTES.signIn}>
                Sign in
              </a>
            </div>
          </article>
        </div>
      </div>
    </main>
  );
}
