'use client';

/* pick a week or month (and, for admin, a brand) and open its printable report in a new tab. */
import { useId, useState } from 'react';
import { Dropdown } from '@/components/ui/Dropdown';

export function ReportDownload({
  periods,
  brands,
  printHref,
}: {
  periods: { value: string; label: string; kind: string }[];
  brands?: { id: string; name: string }[];
  printHref: string;
}) {
  const uid = useId();
  const [period, setPeriod] = useState(periods[0]?.value ?? '');
  const [brand, setBrand] = useState(brands?.[0]?.id ?? '');
  const href = printHref + '?' + (brands ? 'brand=' + encodeURIComponent(brand) + '&' : '') + 'period=' + period;
  const months = periods.filter((p) => p.kind === 'Monthly');
  const weeks = periods.filter((p) => p.kind === 'Weekly');
  return (
    <div className="m-reportHist__pick">
      {brands && (
        <div className="m-reportHist__field">
          <label className="a-field__label" htmlFor={uid + 'b'}>
            Brand
          </label>
          <Dropdown
            id={uid + 'b'}
            value={brand}
            onChange={setBrand}
            placeholder="No brands yet"
            options={brands.map((b) => ({ value: b.id, label: b.name }))}
          />
        </div>
      )}
      <div className="m-reportHist__field">
        <label className="a-field__label" htmlFor={uid + 'p'}>
          Period
        </label>
        <Dropdown
          id={uid + 'p'}
          value={period}
          onChange={setPeriod}
          options={[
            ...months.map((p) => ({ value: p.value, label: p.label, group: 'Months' })),
            ...weeks.map((p) => ({ value: p.value, label: p.label, group: 'Weeks' })),
          ]}
        />
      </div>
      <a className="a-button -primary" href={href} target="_blank" rel="noopener">
        Download PDF
      </a>
    </div>
  );
}
