/* AIC Creator Platform: how it works, in detail. Home keeps only headings and product crops; the explanations
   behind them live here. */
import type { Metadata } from 'next';
import { Icon } from '@/components/ui/Icon';
import { OG_IMAGE } from '@/lib/site';

const DESCRIPTION =
  'How AIC tracks a creator sale on Amazon, from the tracking link to the monthly statement, and what brands and creators see.';

export const metadata: Metadata = {
  title: 'How it works: AIC Creator Platform',
  description: DESCRIPTION,
  openGraph: {
    type: 'website',
    siteName: 'AIC Creator Platform',
    locale: 'en_US',
    title: 'How it works: AIC Creator Platform',
    description: DESCRIPTION,
    images: [OG_IMAGE],
  },
};

const STEPS: [string, string, string][] = [
  [
    'i-link',
    'Copy the link',
    'Each creator gets their own tracking link for each placement: ManyChat, a Facebook bio button and link-in-bio. Every link is a unique Amazon Attribution tag for that creator, brand, campaign and placement.',
  ],
  [
    'i-tap',
    'A shopper taps it',
    'The link opens the product on Amazon. The click is counted, then the detail page views and add-to-carts that follow.',
  ],
  [
    'i-amazon',
    'Amazon reports the sale',
    "When the shopper buys, the purchase, units and sales sync back from Amazon against that creator's link. The amount shows as settling until its 14 day window closes.",
  ],
  [
    'i-percent',
    'The creator earns',
    "Commission is worked out at that creator's rate for the placement, plus any monthly retainer. Amazon Attribution doesn't report returns, so refunds go on the creator's statement as adjustments.",
  ],
];

export default function Page() {
  return (
    <main id="main" tabIndex={-1}>
      <div className="t-public u-onNavy">
        <article className="u-container o-legal o-details u-onLight">
          <h1 className="o-legal__title">How it works</h1>
          <p className="o-legal__intro">
            A tracking link for every creator, campaign and placement. Amazon sales sync on their own, and every monthly
            statement shows what is final and what is still settling.
          </p>

          <h2 id="steps">Follow one sale, from link to statement</h2>
          <p>The same four steps run for every creator, campaign and placement.</p>
          <ol className="o-details__steps">
            {STEPS.map(([icon, title, text]) => (
              <li key={title} className="o-details__step">
                <span className="a-iconTile" aria-hidden="true">
                  <Icon name={icon} />
                </span>
                <div>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </div>
              </li>
            ))}
          </ol>

          <h2 id="for-brands">For brands</h2>
          <p>
            Connect your Amazon Ads account in a few clicks. Your dashboard shows campaign and creator performance, top
            creators and trends, with weekly and monthly email reports and CSV export. Each brand only ever sees its own
            data.
          </p>
          <h3>Final sales, with the last 14 days in view</h3>
          <p>
            The big figure is what Amazon has finished reporting. Under it, a bar for each of the last 14 days shows how
            much is still settling, so recent days never read as a drop in sales.
          </p>
          <h3>Sales by placement</h3>
          <p>
            ManyChat, Facebook bio button and link-in-bio each get their own line, for every creator and campaign, so
            you can see which channel performs best.
          </p>
          <p className="o-details__note">
            Amazon Attribution is only available to sellers enrolled in Brand Registry and to vendors, in supported
            marketplaces, so each brand must qualify.
          </p>

          <h2 id="for-creators">For creators</h2>
          <p>
            Pick the placements you use, copy a link for each one, and follow your clicks, sales and earnings from your
            phone. Your monthly statement shows commission by placement, any retainer and any refund adjustments, line
            by line.
          </p>

          <h2 id="access">Getting access</h2>
          <p>
            Brands and agencies can request access. The AIC team sets up each brand and invites its team, then you
            connect Amazon Ads in a few clicks. Creators apply, and once approved can be invited to brand campaigns.
          </p>
          <div className="o-details__ctas">
            <a className="a-button -primary" href="/request-access">
              Request access
              <Icon name="i-arrow" className="a-svg a-button__arrow" />
            </a>
            <a className="a-button -ghost" href="/apply">
              Apply as a creator
            </a>
          </div>
        </article>
      </div>
    </main>
  );
}
