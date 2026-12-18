/* AIC Creator Platform: stand-in figures that lived in the static front end's global.js.
   They feed only the public illustrations (Home, brand onboarding, the sign-in backdrop). Only lib/data's query
   functions read this file; pages and components never import it. */
import type { OverviewCreator, OverviewPlacement, SearchIndex } from '@/lib/types';
import { ROUTES } from '@/lib/routes';

/** Haverly Skin sales by day, Nov 3 to Dec 2 (today). The last 14 days (Nov 19 to Dec 2) are still settling. */
export const SALES = [
  1606.77, 1555.19, 1606.65, 1666.26, 1968.73, 1845.21, 1593.02, 1787.65, 1656.17, 1522.08, 1965.24, 1994.66, 2008.16,
  1914.95, 1822.83, 1832.68, 1479.17, 1728.89, 1803.54, 1671.59, 1612.91, 1464.42, 1592.37, 1372.71, 1451.26, 1507.0,
  1369.07, 1174.15, 934.63, 708.44,
];
export const SALES_P = [
  1498.82, 1759.85, 1847.15, 1726.28, 1684.53, 1690.0, 1724.39, 1529.89, 1683.35, 1849.12, 1821.26, 1760.83, 1690.45,
  1771.1,
];
export const CLICKS = [
  510, 493, 510, 529, 624, 585, 505, 567, 525, 535, 571, 633, 637, 607, 578, 581, 591, 694, 729, 681, 665, 613, 680,
  604, 664, 730, 719, 695, 667, 698,
];
export const FINAL_DAYS = 16;

export const OVERVIEW_SERIES = {
  dpv: [
    253, 238, 251, 248, 292, 278, 252, 276, 252, 264, 278, 304, 321, 303, 276, 287, 287, 347, 357, 316, 327, 272, 305,
    272, 271, 291, 253, 231, 185, 138,
  ],
  dpvP: [290, 353, 365, 327, 341, 289, 330, 304, 314, 357, 336, 346, 335, 345],
  atc: [
    67, 61, 66, 67, 79, 73, 66, 75, 66, 69, 69, 81, 81, 80, 75, 72, 73, 87, 85, 83, 78, 70, 76, 70, 69, 73, 67, 61, 45,
    35,
  ],
  atcP: [74, 89, 87, 85, 81, 74, 82, 78, 81, 90, 90, 91, 81, 88],
  purchases: [
    33, 33, 34, 35, 39, 37, 32, 38, 35, 33, 35, 39, 40, 39, 37, 36, 35, 43, 45, 42, 43, 38, 40, 35, 37, 36, 36, 30, 24,
    18,
  ],
  purchasesP: [36, 44, 46, 44, 44, 40, 44, 39, 43, 45, 48, 46, 44, 46],
  units: [
    38, 38, 39, 41, 45, 43, 37, 44, 41, 38, 41, 45, 46, 45, 43, 42, 41, 50, 52, 49, 50, 44, 46, 41, 43, 42, 42, 35, 28,
    21,
  ],
  unitsP: [42, 51, 53, 51, 51, 46, 51, 45, 50, 52, 56, 53, 51, 53],
};

export const OVERVIEW_PLACES: OverviewPlacement[] = [
  { id: 'mc', name: 'ManyChat', clicks: 7202, fin: 12869.2, rep: 9021.05, proj: 10850.62 },
  { id: 'lib', name: 'Link-in-bio', clicks: 6631, fin: 9014.11, rep: 6318.71, proj: 7600.22 },
  { id: 'fb', name: 'Facebook bio button', clicks: 4587, fin: 6462.94, rep: 4530.39, proj: 5449.21 },
];

/* the illustration predates the ManyChat growth link: it reads zero there, so the totals stay as drawn */
type StandInCreator = Omit<OverviewCreator, 'fin' | 'rep' | 'proj' | 'clk' | 'form'> & {
  [K in 'fin' | 'rep' | 'proj' | 'clk']: Omit<OverviewCreator[K], 'mcg'>;
} & { form: Omit<OverviewCreator['form'], 'mcg'> };
const withGrowth = (c: StandInCreator): OverviewCreator => ({
  ...c,
  fin: { ...c.fin, mcg: 0 },
  rep: { ...c.rep, mcg: 0 },
  proj: { ...c.proj, mcg: 0 },
  clk: { ...c.clk, mcg: 0 },
  form: { ...c.form, mcg: [0, 0, 0, 0, 0, 0] },
});

const CREATORS_DRAWN: StandInCreator[] = [
  {
    n: 'Imani Brooks',
    h: 'imanimakes',
    img: 'creator-gimbal-grey-square-96.webp',
    fin: { mc: 2364.16, lib: 1901.0, fb: 1230.0 },
    rep: { mc: 986.67, lib: 612.0, fb: 408.75 },
    proj: { mc: 1186.78, lib: 736.12, fb: 491.65 },
    clk: { mc: 1104, lib: 812, fb: 494 },
    form: { all: [0, 0, 1, -1, 1, 1], mc: [0, 0, -1, 0, 1, -1], lib: [1, -1, 1, 1, 1, 1], fb: [1, -1, 1, 1, 0, 1] },
  },
  {
    n: 'Sadie Quinn',
    h: 'sadiequinn',
    img: 'creator-red-hair-beanie-96.webp',
    fin: { mc: 1127.41, lib: 706.65, fb: 1058.99 },
    rep: { mc: 817.69, lib: 570.12, fb: 661.85 },
    proj: { mc: 969.01, lib: 696.36, fb: 796.7 },
    clk: { mc: 745, lib: 421, fb: 567 },
    form: { all: [1, 0, 1, 1, 1, 0], mc: [1, 1, 1, 1, 1, 1], lib: [0, 1, 1, 1, -1, 0], fb: [1, 0, 0, 0, 1, 0] },
  },
  {
    n: 'Marcus Webb',
    h: 'marcuswebb',
    img: 'creator-hand-chin-teal-96.webp',
    fin: { mc: 1089.0, lib: 1241.41, fb: 231.02 },
    rep: { mc: 765.72, lib: 924.21, fb: 147.84 },
    proj: { mc: 921.51, lib: 1144.02, fb: 180.7 },
    clk: { mc: 807, lib: 693, fb: 134 },
    form: { all: [1, 1, 0, -1, 0, 1], mc: [1, 1, 1, -1, 0, -1], lib: [1, 1, 1, 1, 1, 0], fb: [1, -1, 0, 0, 1, 1] },
  },
  {
    n: 'Ana Ferreira',
    h: 'ana.ferreira',
    img: 'creator-curls-outdoor-96.webp',
    fin: { mc: 726.49, lib: 670.63, fb: 649.04 },
    rep: { mc: 564.69, lib: 558.62, fb: 437.89 },
    proj: { mc: 674.57, lib: 677.04, fb: 520.72 },
    clk: { mc: 544, lib: 430, fb: 446 },
    form: { all: [1, 0, 0, -1, 1, 0], mc: [1, 1, -1, 1, 1, 1], lib: [1, 1, 1, -1, 0, 1], fb: [0, 0, 1, 0, 1, -1] },
  },
  {
    n: 'Theo Lindqvist',
    h: 'theo.lindq',
    img: 'creator-glasses-green-tee-96.webp',
    fin: { mc: 693.65, lib: 645.8, fb: 574.76 },
    rep: { mc: 414.51, lib: 404.27, fb: 442.79 },
    proj: { mc: 506.03, lib: 473.69, fb: 529.76 },
    clk: { mc: 473, lib: 313, fb: 312 },
    form: { all: [-1, -1, 1, 1, 0, 1], mc: [1, 0, 0, 0, 0, -1], lib: [-1, 1, -1, 1, 1, 1], fb: [0, 0, 0, 1, 1, -1] },
  },
  {
    n: 'Priya Raman',
    h: 'priyaraman',
    img: 'creator-long-hair-park-96.webp',
    fin: { mc: 692.05, lib: 834.89, fb: 160.91 },
    rep: { mc: 514.86, lib: 649.52, fb: 119.71 },
    proj: { mc: 626.85, lib: 795.0, fb: 147.57 },
    clk: { mc: 494, lib: 501, fb: 106 },
    form: { all: [1, 1, 1, -1, 1, -1], mc: [0, 1, 1, -1, 1, -1], lib: [1, 1, 1, 0, 1, 0], fb: [1, 0, 0, 1, 0, 0] },
  },
  {
    n: 'Jade Okafor',
    h: 'jadeokafor',
    img: 'creator-ring-light-phone-96.webp',
    fin: { mc: 654.92, lib: 459.39, fb: 238.16 },
    rep: { mc: 428.63, lib: 399.12, fb: 160.82 },
    proj: { mc: 524.22, lib: 484.68, fb: 193.28 },
    clk: { mc: 603, lib: 276, fb: 138 },
    form: { all: [-1, 1, -1, 1, 0, 0], mc: [1, 1, 1, 0, 1, 0], lib: [0, 1, 0, 1, 1, 1], fb: [1, 1, -1, 0, 1, 1] },
  },
  {
    n: 'Lena Morales',
    h: 'lenamorales',
    img: 'creator-phone-call-cream-96.webp',
    fin: { mc: 569.14, lib: 504.12, fb: 170.85 },
    rep: { mc: 420.9, lib: 352.89, fb: 117.25 },
    proj: { mc: 503.65, lib: 427.66, fb: 140.98 },
    clk: { mc: 434, lib: 341, fb: 125 },
    form: { all: [1, 0, 1, 1, 0, -1], mc: [1, 0, 0, 0, -1, 0], lib: [0, 0, -1, 1, 0, 1], fb: [1, 1, 1, 1, 0, 1] },
  },
];
export const OVERVIEW_CREATORS: OverviewCreator[] = CREATORS_DRAWN.map(withGrowth);

/** last week's position for each of this week's positions, per placement, so a move is always possible from that rank */
export const OVERVIEW_LAST_WEEK = {
  all: [1, 0, 2, 4, 3, 5, 7, 6],
  mc: [0, 3, 1, 2, 5, 4, 6, 7],
  mcg: [0, 1, 2, 3, 4, 5, 6, 7],
  lib: [2, 0, 1, 3, 4, 7, 5, 6],
  fb: [1, 2, 0, 3, 6, 4, 5, 7],
};
export const OVERVIEW_AOV = 49.3;

/* The example creator's earnings tile (Home). Commission by day, Nov 3 to Dec 2: stand-ins shaped on the
   brand's sales and scaled to the tile's own totals ($572.20 final, $212.30 settling, $784.50 commission).
   The estimate follows her final-day run rate, so the last 14 days never read as
   earnings halving. */
export const COMMISSION = [
  32.43, 31.39, 32.43, 33.64, 39.74, 37.25, 32.16, 36.09, 33.43, 30.72, 39.67, 40.26, 40.54, 38.66, 36.8, 36.99, 15.8,
  18.47, 19.26, 17.86, 17.23, 15.65, 17.01, 14.67, 15.51, 16.1, 14.63, 12.55, 9.99, 7.57,
];
export const COMMISSION_P = [
  30.26, 35.52, 37.29, 34.85, 34.0, 34.11, 34.81, 30.88, 33.98, 37.33, 36.76, 35.54, 34.12, 35.75,
];

/* Top bar search: names, handles, campaigns and placements in the stand-in data. */
const r = ROUTES;
export const SEARCH: Record<'brand' | 'admin', SearchIndex> = {
  brand: {
    groups: ['Creators', 'Campaigns', 'Tracking links'],
    items: [
      { group: 'Creators', title: 'Imani Brooks', sub: '@imanimakes', href: r.brandCreators + '#imanimakes' },
      { group: 'Creators', title: 'Sadie Quinn', sub: '@sadiequinn', href: r.brandCreators + '#sadiequinn' },
      { group: 'Creators', title: 'Marcus Webb', sub: '@marcuswebb', href: r.brandCreators + '#marcuswebb' },
      { group: 'Creators', title: 'Ana Ferreira', sub: '@ana.ferreira', href: r.brandCreators + '#ana.ferreira' },
      { group: 'Creators', title: 'Theo Lindqvist', sub: '@theo.lindq', href: r.brandCreators + '#theo.lindq' },
      { group: 'Creators', title: 'Priya Raman', sub: '@priyaraman', href: r.brandCreators + '#priyaraman' },
      { group: 'Creators', title: 'Jade Okafor', sub: '@jadeokafor', href: r.brandCreators + '#jadeokafor' },
      { group: 'Creators', title: 'Lena Morales', sub: '@lenamorales', href: r.brandCreators + '#lenamorales' },
      {
        group: 'Campaigns',
        title: 'Winter glow',
        sub: '18 creators, ends Dec 31',
        href: r.brandCampaigns + '#winter-glow',
      },
      {
        group: 'Campaigns',
        title: 'Holiday sets',
        sub: '12 creators, ends Dec 24',
        href: r.brandCampaigns + '#holiday-sets',
      },
      {
        group: 'Campaigns',
        title: 'Retinol launch',
        sub: '8 creators, ends Jan 15',
        href: r.brandCampaigns + '#retinol-launch',
      },
      {
        group: 'Tracking links',
        title: 'Imani Brooks, ManyChat',
        sub: 'Winter glow',
        href: r.brandLinks,
        extra: 'manychat',
      },
      {
        group: 'Tracking links',
        title: 'Imani Brooks, Link-in-bio',
        sub: 'Winter glow',
        href: r.brandLinks,
        extra: 'link-in-bio link in bio',
      },
      {
        group: 'Tracking links',
        title: 'Imani Brooks, Facebook bio button',
        sub: 'Winter glow',
        href: r.brandLinks,
        extra: 'facebook bio button',
      },
    ],
    none: 'Search looks at creator names and handles, campaign names and tracking links.',
  },
  admin: {
    groups: ['Brands', 'Creators', 'Campaigns', 'Tracking links'],
    items: [
      { group: 'Brands', title: 'Haverly Skin', sub: 'Connected, 3 campaigns', href: r.adminBrand },
      {
        group: 'Brands',
        title: 'Northfield Naturals',
        sub: 'Connected, 2 campaigns',
        href: r.adminBrands + '#northfield-naturals',
      },
      {
        group: 'Brands',
        title: 'Copperleaf Kitchen',
        sub: 'Failed, 2 campaigns',
        href: r.adminBrands + '#copperleaf-kitchen',
      },
      { group: 'Brands', title: 'Fernway Home', sub: 'Connected', href: r.adminBrands + '#fernway-home' },
      { group: 'Brands', title: 'Hollow Creek Pets', sub: 'Connected', href: r.adminBrands + '#hollow-creek-pets' },
      { group: 'Brands', title: 'Juniper Row Hair', sub: 'Connected', href: r.adminBrands + '#juniper-row-hair' },
      { group: 'Brands', title: 'Pipwell Baby', sub: 'Connected', href: r.adminBrands + '#pipwell-baby' },
      { group: 'Brands', title: 'Tidewell Fitness', sub: 'Connected', href: r.adminBrands + '#tidewell-fitness' },
      { group: 'Brands', title: 'Briarleaf Tea', sub: 'Not connected', href: r.adminBrands + '#briarleaf-tea' },
      { group: 'Brands', title: 'Cairnline Gear', sub: 'Invite sent', href: r.adminBrands + '#cairnline-gear' },
      {
        group: 'Creators',
        title: 'Imani Brooks',
        sub: '@imanimakes',
        href: r.adminCreator,
        extra: 'imani@mail.example',
      },
      {
        group: 'Creators',
        title: 'Rafe Donnelly',
        sub: '@rafedonnelly',
        href: r.adminCreators + '#rafedonnelly',
        extra: 'rafe.donnelly@mail.example',
      },
      {
        group: 'Creators',
        title: 'Arjun Mehta',
        sub: '@arjuncooks',
        href: r.adminCreators + '#arjuncooks',
        extra: 'arjun.mehta@mail.example',
      },
      {
        group: 'Creators',
        title: 'Sadie Quinn',
        sub: '@sadiequinn',
        href: r.adminCreators + '#sadiequinn',
        extra: 'sadie.quinn@mail.example',
      },
      {
        group: 'Creators',
        title: 'Marcus Webb',
        sub: '@marcuswebb',
        href: r.adminCreators + '#marcuswebb',
        extra: 'marcus.webb@mail.example',
      },
      {
        group: 'Creators',
        title: 'Theo Lindqvist',
        sub: '@theo.lindq',
        href: r.adminCreators + '#theo.lindq',
        extra: 'theo.lindqvist@mail.example',
      },
      {
        group: 'Creators',
        title: 'Ana Ferreira',
        sub: '@ana.ferreira',
        href: r.adminCreators + '#ana.ferreira',
        extra: 'ana.ferreira@mail.example',
      },
      {
        group: 'Creators',
        title: 'Jade Okafor',
        sub: '@jadeokafor',
        href: r.adminCreators + '#jadeokafor',
        extra: 'jade.okafor@mail.example',
      },
      { group: 'Campaigns', title: 'Winter glow', sub: 'Haverly Skin', href: r.adminCampaigns + '#winter-glow' },
      { group: 'Campaigns', title: 'Holiday sets', sub: 'Haverly Skin', href: r.adminCampaigns + '#holiday-sets' },
      { group: 'Campaigns', title: 'Retinol launch', sub: 'Haverly Skin', href: r.adminCampaigns + '#retinol-launch' },
      {
        group: 'Campaigns',
        title: 'Morning routine',
        sub: 'Northfield Naturals',
        href: r.adminCampaigns + '#morning-routine',
      },
      {
        group: 'Campaigns',
        title: 'Spring reset',
        sub: 'Northfield Naturals',
        href: r.adminCampaigns + '#spring-reset',
      },
      {
        group: 'Campaigns',
        title: 'Holiday baking',
        sub: 'Copperleaf Kitchen',
        href: r.adminCampaigns + '#holiday-baking',
      },
      { group: 'Campaigns', title: 'Calm paws', sub: 'Hollow Creek Pets', href: r.adminCampaigns + '#calm-paws' },
      { group: 'Campaigns', title: 'Curl care', sub: 'Juniper Row Hair', href: r.adminCampaigns + '#curl-care' },
      { group: 'Campaigns', title: 'First foods', sub: 'Pipwell Baby', href: r.adminCampaigns + '#first-foods' },
      {
        group: 'Tracking links',
        title: 'Imani Brooks, ManyChat',
        sub: 'Haverly Skin, Winter glow',
        href: r.adminLinks,
        extra: 'manychat',
      },
      {
        group: 'Tracking links',
        title: 'Imani Brooks, Link-in-bio',
        sub: 'Haverly Skin, Winter glow',
        href: r.adminLinks,
        extra: 'link-in-bio link in bio',
      },
      {
        group: 'Tracking links',
        title: 'Imani Brooks, Facebook bio button',
        sub: 'Haverly Skin, Winter glow',
        href: r.adminLinks,
        extra: 'facebook bio button',
      },
    ],
    none: 'Search looks at brand names, creator names, handles and emails, campaign names and tracking links.',
  },
};
