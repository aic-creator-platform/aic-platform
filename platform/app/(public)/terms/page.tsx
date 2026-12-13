import type { Metadata } from 'next';
import { OG_IMAGE } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Terms of use: AIC Creator Platform',
  description: 'How AIC Creator Platform works for admins, brands and creators.',
  openGraph: {
    type: 'website',
    siteName: 'AIC Creator Platform',
    locale: 'en_US',
    title: 'Terms of use: AIC Creator Platform',
    description: 'How AIC Creator Platform works for admins, brands and creators.',
    images: [OG_IMAGE],
  },
};

export default function Page() {
  return (
    <main id="main" tabIndex={-1}>
      <div className="t-public u-onNavy">
        {/* Pending from AIC: their own terms of use and legal entity name replace this text. */}
        <article className="u-container o-legal u-onLight">
          <h1 className="o-legal__title">Terms of use</h1>
          <p className="o-legal__intro">
            These terms cover your use of AIC Creator Platform as an admin, a brand or a creator.
          </p>
          <h2>Accounts and roles</h2>
          <p>
            Everyone signs in with their own account. Admins manage brands, creators, campaigns, commission rules and
            user access. Brand users see only their own brand&apos;s data. Creators see their own links, clicks, sales
            and earnings.
          </p>
          <h2>Amazon data</h2>
          <p>
            Sales data comes from Amazon Attribution, through each brand&apos;s connected Amazon Ads account.
            Attribution data uses a 14 day window, so sales figures keep updating for two weeks after each click. Amazon
            Attribution reports purchases and sales but not returns, so refunds are recorded as adjustments by an admin
            and shown on the creator&apos;s statement.
          </p>
          <h2>Commissions and statements</h2>
          <p>
            Commission is worked out from each creator&apos;s attributed sales, at the rate set for each placement, plus
            any monthly retainer. An admin approves and locks each monthly statement. Payments to creators are made
            outside the platform.
          </p>
          <h2>Questions</h2>
          <p>
            {'Contact the AIC team through the '}
            <a className="a-link" href="/request-access">
              request access form
            </a>
            .
          </p>
        </article>
      </div>
    </main>
  );
}
