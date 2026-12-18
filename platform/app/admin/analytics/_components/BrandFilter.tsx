'use client';
/* AIC Creator Platform: the Trends brand filter: all brands or one, kept in the address (?brand=<slug>) so the
   server reads that brand's figures and the view can be shared. */
import { usePathname, useRouter } from 'next/navigation';
import { Dropdown } from '@/components/ui/Dropdown';

export function BrandFilter({ brands, value }: { brands: { slug: string; name: string }[]; value: string }) {
  const router = useRouter();
  const path = usePathname();
  return (
    <Dropdown
      className="-pill"
      label="Brand"
      value={value}
      onChange={(v) =>
        router.push(path + (v === 'all' ? '' : '?brand=' + encodeURIComponent(v)) + window.location.hash)
      }
      options={[{ value: 'all', label: 'All brands' }, ...brands.map((b) => ({ value: b.slug, label: b.name }))]}
    />
  );
}
