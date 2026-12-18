/* AIC Creator Platform: the seed's frozen copy of the stand-in commission setup (the 214-creator roster, defaults and
   overrides the screens were designed around). Only db/seed reads it; the app reads rules from the database
   (lib/data/commissions.ts). Originally: commission rules: every creator for the picker, the default rates per brand and
   per campaign, each creator's own overrides, and the change history. Returns stand-in data that agrees with the
   creators, campaigns and brands tables (214 creators; Haverly Skin's 38 by name). */
import type { CommissionRuleView } from '@/lib/types';

export interface Rates {
  mc: number;
  lib: number;
  fb: number;
  /** monthly retainer, dollars */
  ret: number;
}

export interface CommissionCreator {
  name: string;
  handle: string;
  brand: string;
  campaign: string;
}

export interface CommissionDefault {
  /** "brand" rows apply to every campaign of the brand without its own row */
  kind: 'brand' | 'campaign';
  brand: string;
  campaign?: string;
  rates: Rates;
  effectiveFrom: string;
}

export interface CommissionOverride {
  creator: string;
  rates: Rates;
  effectiveFrom: string;
}

export interface CommissionChange {
  when: string;
  who: string;
  /** a creator's name, or "Winter glow default" */
  subject: string;
  field: string;
  from: string;
  to: string;
  effectiveFrom: string;
}

export interface CommissionSetup {
  creators: CommissionCreator[];
  defaults: CommissionDefault[];
  overrides: CommissionOverride[];
  history: CommissionChange[];
}

/* Haverly Skin's 38, as the brand's creators table lists them */
const HAVERLY: [string, string, string][] = [
  ['Imani Brooks', 'imanimakes', 'Winter glow'],
  ['Sadie Quinn', 'sadiequinn', 'Winter glow'],
  ['Marcus Webb', 'marcuswebb', 'Winter glow'],
  ['Ana Ferreira', 'ana.ferreira', 'Winter glow'],
  ['Theo Lindqvist', 'theo.lindq', 'Holiday sets'],
  ['Priya Raman', 'priyaraman', 'Winter glow'],
  ['Jade Okafor', 'jadeokafor', 'Holiday sets'],
  ['Lena Morales', 'lenamorales', 'Holiday sets'],
  ['Grace Mwangi', 'gracemwangi', 'Holiday sets'],
  ['Hollis Grant', 'hollisgrant', 'Winter glow'],
  ['Iris Fenn', 'irisfenn', 'Holiday sets'],
  ['Mei Tanaka', 'meitanaka', 'Winter glow'],
  ['Femi Lawal', 'femilawal', 'Holiday sets'],
  ['Callie Ross', 'callieross', 'Winter glow'],
  ['Sienna Doyle', 'siennadoyle', 'Holiday sets'],
  ['Dev Malhotra', 'devmakesup', 'Winter glow'],
  ['Rosa Nguyen', 'rosanguyen', 'Holiday sets'],
  ['Esme Calder', 'esme.calder', 'Winter glow'],
  ['Tobi Adebayo', 'tobiadebayo', 'Winter glow'],
  ['Hattie Lowe', 'hattielowe', 'Holiday sets'],
  ['Wren Hadley', 'wrenhadley', 'Winter glow'],
  ['Mara Quill', 'maraquill', 'Holiday sets'],
  ['Louisa Park', 'louisapark', 'Winter glow'],
  ['Yara Haddad', 'yarahaddad', 'Retinol launch'],
  ['Farah Siddiqui', 'farahskin', 'Winter glow'],
  ['Ines Duarte', 'ines.duarte', 'Holiday sets'],
  ['June Okoro', 'juneokoro', 'Winter glow'],
  ['Clara Voss', 'claravoss', 'Retinol launch'],
  ['Poppy Hart', 'poppyhart', 'Holiday sets'],
  ['Amara Eze', 'amaraeze', 'Retinol launch'],
  ['Bea Lindholm', 'bealindholm', 'Winter glow'],
  ['Lucy Penhall', 'lucypenhall', 'Retinol launch'],
  ['Carmen Vidal', 'carmen.vidal', 'Winter glow'],
  ['Noor Saleh', 'noorsaleh', 'Retinol launch'],
  ['Nell Ashby', 'nellashby', 'Winter glow'],
  ['Kit Marsden', 'kitmarsden', 'Retinol launch'],
  ['Tess Galloway', 'tessgalloway', 'Retinol launch'],
  ['Abby Shaw', 'abbyshaw', 'Retinol launch'],
];

/* the other brands: named creators from the admin creators table first, then the rest of each brand's roster */
const OTHERS: { brand: string; campaigns: string[]; count: number; named: [string, string, string][] }[] = [
  {
    brand: 'Northfield Naturals',
    campaigns: ['Morning routine', 'Spring reset'],
    count: 40,
    named: [
      ['Rafe Donnelly', 'rafedonnelly', 'Morning routine'],
      ['Niamh Corrigan', 'niamhcorrigan', 'Morning routine'],
    ],
  },
  {
    brand: 'Copperleaf Kitchen',
    campaigns: ['Holiday baking', 'Cast iron basics'],
    count: 30,
    named: [
      ['Arjun Mehta', 'arjuncooks', 'Holiday baking'],
      ['Lottie Fraser', 'lottiebakes', 'Holiday baking'],
    ],
  },
  {
    brand: 'Fernway Home',
    campaigns: ['Cozy corners'],
    count: 26,
    named: [
      ['Hugo Bellamy', 'hugobellamy', 'Cozy corners'],
      ['Daisy Pemberton', 'daisypemberton', 'Cozy corners'],
    ],
  },
  {
    brand: 'Hollow Creek Pets',
    campaigns: ['Calm paws'],
    count: 26,
    named: [
      ['Sam Whitlock', 'samandmilo', 'Calm paws'],
      ['Maya Lund', 'mayalund', 'Calm paws'],
    ],
  },
  {
    brand: 'Juniper Row Hair',
    campaigns: ['Curl care', 'Summer shine'],
    count: 22,
    named: [
      ['Zuri Banks', 'zuricurls', 'Curl care'],
      ['Celeste Marin', 'celestemarin', 'Curl care'],
    ],
  },
  {
    brand: 'Pipwell Baby',
    campaigns: ['First foods'],
    count: 22,
    named: [
      ['Beth Calloway', 'bethcalloway', 'First foods'],
      ['Leah Sandoval', 'leahsandoval', 'First foods'],
    ],
  },
  { brand: 'Tidewell Fitness', campaigns: ['Fresh start'], count: 10, named: [] },
];

const FIRST = [
  'Aaliyah',
  'Ben',
  'Cora',
  'Dylan',
  'Elena',
  'Finn',
  'Gemma',
  'Harper',
  'Isaac',
  'Jonah',
  'Keira',
  'Liam',
  'Mila',
  'Nadia',
  'Oscar',
  'Paige',
  'Quinn',
  'Rhea',
  'Silas',
  'Talia',
  'Uma',
  'Victor',
  'Willa',
  'Xavi',
  'Yusuf',
  'Zara',
  'Ada',
  'Bram',
  'Chloe',
  'Dante',
  'Eve',
  'Felix',
  'Greta',
  'Hana',
  'Ivo',
  'Jules',
  'Kofi',
  'Lila',
  'Milo',
  'Nina',
];
const LAST = [
  'Abbott',
  'Barlow',
  'Castillo',
  'Dunn',
  'Ellison',
  'Foley',
  'Garner',
  'Hale',
  'Ibarra',
  'Jensen',
  'Kerr',
  'Lowry',
  'Mercer',
  'Nakamura',
  'Osei',
  'Pryce',
  'Rowe',
  'Santos',
  'Thorne',
  'Underwood',
  'Vance',
  'Whitaker',
  'Yates',
  'Zeller',
  'Ashford',
  'Brennan',
  'Coates',
  'Delaney',
  'Everett',
  'Fairbank',
  'Gill',
  'Holloway',
  'Iqbal',
  'Joyce',
];

function roster(): CommissionCreator[] {
  const out: CommissionCreator[] = HAVERLY.map(([name, handle, campaign]) => ({
    name,
    handle,
    brand: 'Haverly Skin',
    campaign,
  }));
  const taken = new Set(out.map((c) => c.name));
  let n = 0;
  for (const b of OTHERS) {
    const mine: CommissionCreator[] = b.named.map(([name, handle, campaign]) => ({
      name,
      handle,
      brand: b.brand,
      campaign,
    }));
    mine.forEach((c) => taken.add(c.name));
    while (mine.length < b.count) {
      const name = FIRST[n % FIRST.length] + ' ' + LAST[(n * 7 + Math.floor(n / FIRST.length)) % LAST.length];
      n++;
      if (taken.has(name)) continue;
      taken.add(name);
      mine.push({
        name,
        handle: name.toLowerCase().replace(/[^a-z]+/g, ''),
        brand: b.brand,
        campaign: b.campaigns[mine.length % 5 === 4 && b.campaigns[1] ? 1 : 0],
      });
    }
    out.push(...mine);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const r = (mc: number, lib: number, fb: number, ret = 0): Rates => ({ mc, lib, fb, ret });

/** Everything the commission rules screen needs. Returns stand-in data. */
export async function getCommissionSetup(): Promise<CommissionSetup> {
  const rules = await listCommissionRules();
  return {
    creators: roster(),
    defaults: [
      { kind: 'brand', brand: 'Haverly Skin', rates: r(10, 8, 8), effectiveFrom: 'Oct 1, 2026' },
      {
        kind: 'campaign',
        brand: 'Haverly Skin',
        campaign: 'Winter glow',
        rates: r(12, 10, 8),
        effectiveFrom: 'Oct 6, 2026',
      },
      {
        kind: 'campaign',
        brand: 'Haverly Skin',
        campaign: 'Holiday sets',
        rates: r(10, 8, 8),
        effectiveFrom: 'Oct 20, 2026',
      },
      {
        kind: 'campaign',
        brand: 'Haverly Skin',
        campaign: 'Retinol launch',
        rates: r(12, 10, 8),
        effectiveFrom: 'Nov 17, 2026',
      },
      { kind: 'brand', brand: 'Northfield Naturals', rates: r(10, 8, 6), effectiveFrom: 'Sep 1, 2026' },
      {
        kind: 'campaign',
        brand: 'Northfield Naturals',
        campaign: 'Morning routine',
        rates: r(10, 10, 8),
        effectiveFrom: 'Oct 13, 2026',
      },
      {
        kind: 'campaign',
        brand: 'Northfield Naturals',
        campaign: 'Spring reset',
        rates: r(10, 8, 6),
        effectiveFrom: 'Mar 2, 2027',
      },
      { kind: 'brand', brand: 'Copperleaf Kitchen', rates: r(8, 10, 8), effectiveFrom: 'Sep 1, 2026' },
      {
        kind: 'campaign',
        brand: 'Copperleaf Kitchen',
        campaign: 'Holiday baking',
        rates: r(10, 10, 8),
        effectiveFrom: 'Nov 6, 2026',
      },
      { kind: 'brand', brand: 'Fernway Home', rates: r(8, 10, 8), effectiveFrom: 'Oct 1, 2026' },
      { kind: 'brand', brand: 'Hollow Creek Pets', rates: r(8, 10, 8), effectiveFrom: 'Oct 1, 2026' },
      { kind: 'brand', brand: 'Juniper Row Hair', rates: r(10, 10, 8), effectiveFrom: 'Aug 1, 2026' },
      {
        kind: 'campaign',
        brand: 'Juniper Row Hair',
        campaign: 'Curl care',
        rates: r(12, 10, 8),
        effectiveFrom: 'Nov 3, 2026',
      },
      { kind: 'brand', brand: 'Pipwell Baby', rates: r(10, 8, 8), effectiveFrom: 'Oct 1, 2026' },
      { kind: 'brand', brand: 'Tidewell Fitness', rates: r(10, 8, 6), effectiveFrom: 'Jan 4, 2027' },
    ],
    overrides: rules.map((x) => ({
      creator: x.creator,
      rates: r(x.rates.mc, x.rates.lib, x.rates.fb, x.retainer),
      effectiveFrom: x.creator === 'Imani Brooks' ? 'Nov 1, 2026' : 'Oct 1, 2026',
    })),
    history: [
      {
        when: 'Nov 28, 4:12 pm',
        who: 'Talia Brennan',
        subject: 'Marcus Webb',
        field: 'Monthly retainer',
        from: '$0.00',
        to: '$250.00',
        effectiveFrom: 'Dec 1, 2026',
      },
      {
        when: 'Nov 21, 10:05 am',
        who: 'Owen Marchetti',
        subject: 'Retinol launch default',
        field: 'ManyChat',
        from: '10%',
        to: '12%',
        effectiveFrom: 'Nov 17, 2026',
      },
      {
        when: 'Nov 14, 2:47 pm',
        who: 'Talia Brennan',
        subject: 'Sadie Quinn',
        field: 'Facebook bio button',
        from: '8%',
        to: '10%',
        effectiveFrom: 'Nov 15, 2026',
      },
      {
        when: 'Oct 30, 9:31 am',
        who: 'Lydia Sato',
        subject: 'Imani Brooks',
        field: 'Monthly retainer',
        from: '$400.00',
        to: '$500.00',
        effectiveFrom: 'Nov 1, 2026',
      },
      {
        when: 'Oct 29, 11:18 am',
        who: 'Talia Brennan',
        subject: 'Curl care default',
        field: 'ManyChat',
        from: '10%',
        to: '12%',
        effectiveFrom: 'Nov 3, 2026',
      },
      {
        when: 'Oct 2, 3:56 pm',
        who: 'Owen Marchetti',
        subject: 'Rafe Donnelly',
        field: 'Monthly retainer',
        from: '$250.00',
        to: '$400.00',
        effectiveFrom: 'Oct 1, 2026',
      },
    ],
  };
}

async function listCommissionRules(): Promise<CommissionRuleView[]> {
  return [
    { creator: 'Imani Brooks', rates: { mc: 12, mcg: 12, lib: 10, fb: 8 }, retainer: 500 },
    { creator: 'Marcus Webb', rates: { mc: 10, mcg: 10, lib: 12, fb: 6 }, retainer: 250 },
    { creator: 'Rafe Donnelly', rates: { mc: 10, mcg: 10, lib: 10, fb: 10 }, retainer: 400 },
    { creator: 'Sadie Quinn', rates: { mc: 12, mcg: 12, lib: 8, fb: 10 }, retainer: 0 },
    { creator: 'Sam Whitlock', rates: { mc: 8, mcg: 8, lib: 10, fb: 8 }, retainer: 250 },
    { creator: 'Theo Lindqvist', rates: { mc: 10, mcg: 10, lib: 8, fb: 8 }, retainer: 0 },
  ];
}
