import type { Metadata } from 'next';
import { preload } from 'react-dom';
import { srcSetFor } from '@/components/media/Img';
import { Money } from '@/components/ui/Money';
import { AskBand } from './_components/AskBand';
import { ForBrands } from './_components/ForBrands';
import { ForCreators } from './_components/ForCreators';
import { FourteenDayLine } from './_components/FourteenDayLine';
import { getHomeData } from './_components/homeData';
import { HomeHero } from './_components/HomeHero';
import { HowItWorks } from './_components/HowItWorks';
import { OG_IMAGE } from '@/lib/site';

export const metadata: Metadata = {
  title: 'AIC Creator Platform: creator sales on Amazon, tracked to the payout',
  description:
    'AIC Creator Platform, from AI Creator Accelerator. A tracking link for every creator, campaign and placement, with Amazon sales synced through to each monthly statement.',
  robots: { index: true, follow: true },
  openGraph: {
    type: 'website',
    siteName: 'AIC Creator Platform',
    locale: 'en_US',
    title: 'AIC Creator Platform',
    description:
      'Creator sales on Amazon, tracked to the payout. A tracking link for every creator, campaign and placement.',
    images: [OG_IMAGE],
  },
  /* set here, not as a hand-written tag: Next derives a "summary" card from openGraph otherwise, and the page then
     carried two twitter:card tags */
  twitter: {
    card: 'summary_large_image',
    title: 'AIC Creator Platform',
    description:
      'Creator sales on Amazon, tracked to the payout. A tracking link for every creator, campaign and placement.',
    images: [OG_IMAGE],
  },
};

export default async function Page() {
  /* the LCP image, preloaded as the static head did */
  preload('/images/creators/creator-gimbal-grey.jpg', {
    as: 'image',
    type: 'image/webp',
    imageSrcSet: srcSetFor('creators/creator-gimbal-grey.jpg'),
    imageSizes: '88px',
    fetchPriority: 'high',
  });
  const d = await getHomeData();
  return (
    <>
      <main id="main" tabIndex={-1}>
        <div className="t-home u-onNavy">
          <HomeHero d={d} />
          <HowItWorks d={d} />
          <ForBrands d={d} />
          <ForCreators d={d} />
          <FourteenDayLine
            product={d.show.sale.product + ', ' + d.show.sale.units + ' units'}
            amount={<Money v={d.show.sale.amount} />}
            commissionLabel={'Commission, ' + d.place}
            commissionNote={d.ofSale}
            commission={<Money v={d.saleCommission} />}
          />
          <AskBand />
        </div>
      </main>
    </>
  );
}
