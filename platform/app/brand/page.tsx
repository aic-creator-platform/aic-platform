import type { Metadata } from 'next';
import { Icon } from '@/components/ui/Icon';
import { getBrand, getBrandOverview } from '@/lib/data';
import { compareFromParam, spanFromParams } from '@/lib/range';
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

/** the board's key: form pills, latest week */
function BoardLegend() {
  return (
    <div className="m-board__legend">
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

type Asked = Record<'campaign' | 'from' | 'to' | 'vs', string | string[] | undefined>;

export default async function Page({ searchParams }: { searchParams: Promise<Partial<Asked>> }) {
  const brandId = await pageBrand('/brand');
  const q = await searchParams;
  const one = (k: keyof Asked) => (Array.isArray(q[k]) ? q[k][0] : q[k]);
  const data = await getBrandOverview(brandId, {
    campaign: one('campaign'),
    span: spanFromParams(one('from'), one('to')),
    compare: compareFromParam(one('vs')),
  });
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <div className="t-app t-brandOverview">
        <BrandOverview data={data} legend={<BoardLegend />} />
      </div>
    </main>
  );
}
