import type { Metadata } from 'next';
import { getCommissionSetup } from '@/lib/data';
import { CommissionRules } from './_components/CommissionRules';
import { requireArea } from '@/lib/server/viewer';

export const metadata: Metadata = {
  title: 'Commission rules: AIC Creator Platform',
  description: 'What each creator earns, by placement, retainer or both.',
  robots: { index: false },
};

export default async function Page() {
  await requireArea('admin');
  const setup = await getCommissionSetup();
  const today = new Date().toISOString().slice(0, 10);
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <div className="t-app t-adminCommissions">
        <div className="o-appCol">
          <div className="o-pageHead">
            <h1 className="u-title">Commission rules</h1>
          </div>
          <p className="o-pageHead__intro">
            Set what each creator earns: a percentage of sales for each placement, a flat monthly retainer, or both. Set
            a brand&apos;s or campaign&apos;s default rates before inviting creators: the invite starts with them.
          </p>
          <CommissionRules setup={setup} initial={setup.creators[0]?.key ?? ''} today={today} />
        </div>
      </div>
    </main>
  );
}
