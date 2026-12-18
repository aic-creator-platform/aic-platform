import type { Metadata } from 'next';
import { Icon } from '@/components/ui/Icon';
import { getBrand, getBrandOverview } from '@/lib/data';
import { BrandOverview } from './_components/BrandOverview';
import { pageBrand } from './_components/pageBrand';

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBrand(await pageBrand());
  return {
    title: 'Overview, ' + brand.name + ': AIC Creator Platform',
    description: 'Final and settling sales from creators, the funnel by day, sales by placement and top creators.',
    robots: { index: false },
  };
}

/** the board's key: tier, form pills, latest week */
function BoardLegend() {
  return (
    <div className="m-board__legend">
      <span className="m-board__key">
        <i className="-tier" />
        Top 10% of creators
      </span>
      <span className="m-board__key -form">
        <span className="a-form__pill -up">
          <Icon name="i-up" />
        </span>
        Sales up on the week before
      </span>
      <span className="m-board__key -form">
        <span className="a-form__pill">
          <Icon name="i-flat" />
        </span>
        Level
      </span>
      <span className="m-board__key -form">
        <span className="a-form__pill -down">
          <Icon name="i-down" />
        </span>
        Down
      </span>
      <span className="m-board__key -form">Latest week is underlined</span>
    </div>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<{ campaign?: string | string[] }> }) {
  const brandId = await pageBrand('/brand');
  const asked = (await searchParams).campaign;
  const data = await getBrandOverview(brandId, Array.isArray(asked) ? asked[0] : asked);
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <div className="t-app t-brandOverview">
        <BrandOverview data={data} legend={<BoardLegend />} />
      </div>
    </main>
  );
}
