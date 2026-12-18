/* What Amazon reports for a campaign or creator beyond its links (lib/server/amazon/sync.ts unsplitRows): links under
   10 lifetime clicks read zero per link, but their clicks still count in the ad group's and the campaign's totals.
   No database: the folds are fed rows directly. */
import { describe, expect, it } from 'vitest';
import type { GroupRow, ReportRow } from '@/lib/server/amazon/client';
import { GroupFold, ReportFold, tagKey, unsplitRows, type BrandGroups } from '@/lib/server/amazon/sync';

const WINDOW = { startDate: '2026-12-01', endDate: '2026-12-30' };
const ZERO = {
  clicks: 0,
  detailPageViews: 0,
  addToCarts: 0,
  purchases: 0,
  unitsSold: 0,
  salesCents: 0,
  totalDetailPageViews: 0,
  totalAddToCarts: 0,
  totalPurchases: 0,
  totalUnitsSold: 0,
  totalSalesCents: 0,
};

const linkRow = (adGroupId: string, creativeId: string, day: string, m: Partial<typeof ZERO>): ReportRow => ({
  date: day,
  campaignId: 'aic-camp',
  adGroupId,
  creativeId,
  publisher: null,
  ...ZERO,
  ...m,
});
const groupRow = (
  level: GroupRow['level'],
  day: string,
  m: Partial<typeof ZERO>,
  ids: Partial<Pick<GroupRow, 'campaignId' | 'campaignName' | 'adGroupId' | 'adGroupName'>> = {},
): GroupRow => ({
  level,
  date: day,
  campaignId: 'aic-camp',
  campaignName: null,
  adGroupId: level === 'ADGROUP' ? 'ag-big' : null,
  adGroupName: null,
  ...ZERO,
  ...m,
  ...ids,
});

const BRAND: BrandGroups = {
  campaigns: new Map([['aic-camp', 'campaign-uuid']]),
  adGroups: new Map([
    ['aic-camp/ag-big', { campaignId: 'campaign-uuid', creatorId: 'creator-big' }],
    ['aic-camp/ag-small', { campaignId: 'campaign-uuid', creatorId: 'creator-small' }],
  ]),
};
const LINKS = new Map([
  [tagKey('aic-camp', 'ag-big', 'mc'), 'link-big-mc'],
  [tagKey('aic-camp', 'ag-big', 'lib'), 'link-big-lib'],
  [tagKey('aic-camp', 'ag-small', 'mc'), 'link-small-mc'],
]);

function folds(links: ReportRow[], groups: GroupRow[]) {
  const fold = new ReportFold(LINKS, WINDOW);
  fold.add(links);
  const grouped = new GroupFold(BRAND, WINDOW);
  grouped.add(groups);
  return unsplitRows(fold, grouped, BRAND);
}

describe('unsplit rows', () => {
  it('gives the creator what their ad group holds beyond their links, and the campaign the rest', () => {
    const day = '2026-12-15';
    const rows = folds(
      [
        // creator-big: one link shown (14 clicks), one hidden (masked: zeros)
        linkRow('ag-big', 'mc', day, { clicks: 14, detailPageViews: 6, addToCarts: 1 }),
        linkRow('ag-big', 'lib', day, {}),
        // creator-small: hidden, and so is their ad group (under 10 lifetime)
        linkRow('ag-small', 'mc', day, {}),
      ],
      [
        groupRow('ADGROUP', day, { clicks: 20, detailPageViews: 9, addToCarts: 1, totalAddToCarts: 2 }),
        groupRow('ADGROUP', day, {}, { adGroupId: 'ag-small' }),
        groupRow('CAMPAIGN', day, { clicks: 26, detailPageViews: 11, addToCarts: 1, totalAddToCarts: 2 }),
      ],
    );
    expect(rows).toEqual([
      {
        campaignId: 'campaign-uuid',
        creatorId: 'creator-big',
        day,
        ...ZERO,
        clicks: 6,
        detailPageViews: 3,
        totalAddToCarts: 2,
      },
      // only creator-small was listed that day without a total of their own, so the remainder is theirs
      { campaignId: 'campaign-uuid', creatorId: 'creator-small', day, ...ZERO, clicks: 6, detailPageViews: 2 },
    ]);
    // links plus unsplit rows add up to Amazon's campaign total
    const clicks = 14 + rows.reduce((a, r) => a + r.clicks, 0);
    expect(clicks).toBe(26);
  });

  it('leaves the campaign’s remainder with nobody when more than one creator could have made it', () => {
    const day = '2026-12-15';
    const rows = folds(
      [linkRow('ag-big', 'lib', day, {}), linkRow('ag-small', 'mc', day, {})],
      [groupRow('CAMPAIGN', day, { clicks: 7, purchases: 1, salesCents: 3999 })],
    );
    expect(rows).toMatchObject([{ creatorId: null, clicks: 7, purchases: 1, salesCents: 3999 }]);
    // and with nobody listed at all
    expect(folds([], [groupRow('CAMPAIGN', day, { clicks: 7 })])).toMatchObject([{ creatorId: null, clicks: 7 }]);
  });

  it('never goes below zero, metric by metric, and adds nothing when the links already hold it all', () => {
    const day = '2026-12-16';
    expect(
      folds(
        [linkRow('ag-big', 'mc', day, { clicks: 30, purchases: 2, salesCents: 5000 })],
        [
          groupRow('ADGROUP', day, { clicks: 30, purchases: 2, salesCents: 5000 }),
          // a campaign row a moment older than the link rows: fewer clicks, never a negative
          groupRow('CAMPAIGN', day, { clicks: 28, purchases: 3, salesCents: 7500 }),
        ],
      ),
    ).toEqual([{ campaignId: 'campaign-uuid', creatorId: null, day, ...ZERO, purchases: 1, salesCents: 2500 }]);
  });

  it('matches our campaign and ad group by Amazon’s id or by its name', () => {
    const day = '2026-12-17';
    const rows = folds(
      [],
      [
        groupRow(
          'ADGROUP',
          day,
          { clicks: 12 },
          { campaignId: '589828721823022985', campaignName: 'aic-camp', adGroupId: '123', adGroupName: 'ag-big' },
        ),
        groupRow('CAMPAIGN', day, { clicks: 15 }, { campaignId: '589828721823022985', campaignName: 'aic-camp' }),
      ],
    );
    expect(rows.map((r) => [r.creatorId, r.clicks])).toEqual([
      ['creator-big', 12],
      [null, 3],
    ]);
  });

  it('leaves out other campaigns, unknown ad groups and days outside the window', () => {
    expect(
      folds(
        [],
        [
          groupRow('CAMPAIGN', '2026-12-10', { clicks: 9000 }, { campaignId: 'lens_c_dk6va0nn' }),
          groupRow('ADGROUP', '2026-12-10', { clicks: 50 }, { adGroupId: 'not-ours' }),
          groupRow('CAMPAIGN', '2026-11-30', { clicks: 40 }),
        ],
      ),
    ).toEqual([]);
  });
});
