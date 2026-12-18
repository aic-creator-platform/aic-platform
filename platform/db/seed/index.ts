/* AIC Creator Platform: development data. `npm run db:reset && npm run db:seed`.
   The same world the screens were designed around (the ten brands, fourteen campaigns, 214 creators, the AIC team and
   the brand teams), with daily Amazon figures generated from a fixed seed, so every run gives the same
   numbers. Recent days are partly reported, as Amazon's 14-day window leaves them, and links under 10 lifetime clicks
   are masked, as Amazon masks them.

   Every seeded account signs in with SEED_PASSWORD (default for this machine: aic-local-2026).
   Refuses a database that already has users, and anything but a local database unless SEED_TARGET=hosted-demo is set
   with a SEED_PASSWORD of 12 or more characters (a hosted demo is reachable from the internet, and the default
   password is in this public repo). */
import { hashPassword } from 'better-auth/crypto';
import { sql } from 'drizzle-orm';
import { getCommissionSetup } from './standin-commissions';
import { copyTable } from '@/lib/data/source';
import { createDb } from '../client';
import * as s from '../schema';

type Placement = (typeof s.PLACEMENTS)[number];

const URL_ = process.env.DATABASE_URL ?? '';
const host = URL_ ? new URL(URL_).hostname : '';
const local = host === '127.0.0.1' || host === 'localhost';
const hostedDemo = process.env.SEED_TARGET === 'hosted-demo';
if (!URL_ || (!local && !hostedDemo)) {
  console.error('db:seed runs against a local database, or a hosted demo with SEED_TARGET=hosted-demo.');
  process.exit(1);
}
if (!local && (process.env.SEED_PASSWORD ?? '').length < 12) {
  console.error('A hosted demo needs its own SEED_PASSWORD of 12 or more characters.');
  process.exit(1);
}
const PASSWORD = process.env.SEED_PASSWORD || 'aic-local-2026';

/* ---- a small deterministic random source (mulberry32) ---- */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20261207);
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];

const slugify = (v: string) =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const initials = (name: string) => {
  const p = name.split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] ?? '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
};
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Oct 6" in this programme: January to April are 2027 (the next season), the rest 2026 */
function dayOf(label: string): string {
  const [mon, day] = label.split(' ');
  const m = MONTHS.indexOf(mon);
  const year = m <= 3 ? 2027 : 2026;
  return `${year}-${String(m + 1).padStart(2, '0')}-${String(Number(day)).padStart(2, '0')}`;
}
/** "Oct 1, 2026" */
function dateOf(label: string): string {
  const [mon, day, year] = label.replace(',', '').split(' ');
  return `${year}-${String(MONTHS.indexOf(mon) + 1).padStart(2, '0')}-${String(Number(day)).padStart(2, '0')}`;
}
const bps = (pct: number) => Math.round(pct * 100);

const PLACEMENT_CODE: Record<Placement, string> = {
  manychat: 'mc',
  'link-in-bio': 'lib',
  'facebook-bio-button': 'fb',
  'manychat-growth': 'mcg',
};
/** share of a creator's clicks each placement brings */
const PLACEMENT_WEIGHT: Record<Placement, number> = {
  manychat: 0.38,
  'link-in-bio': 0.34,
  'facebook-bio-button': 0.2,
  'manychat-growth': 0.08,
};

async function main() {
  const { db, client } = createDb(URL_, { max: 4 });
  try {
    const [{ n }] = (await db.execute(sql`select count(*)::int as n from users`)) as unknown as { n: number }[];
    if (n > 0) {
      console.error('The database already has users. Run `npm run db:reset` first.');
      process.exit(1);
    }

    const hash = await hashPassword(PASSWORD);
    const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
    const yesterday = addDays(today, -1);

    /* ---- people ---- */
    async function addUser(name: string, email: string, role: 'admin' | 'brand' | 'creator', image?: string) {
      const [u] = await db
        .insert(s.users)
        .values({ name, email: email.toLowerCase(), role, emailVerified: true, image: image ?? null })
        .returning({ id: s.users.id });
      await db.insert(s.accounts).values({ userId: u.id, accountId: u.id, providerId: 'credential', password: hash });
      return u.id;
    }

    const admins = [
      ['Lee Carver', 'lee@aic.example'],
      ['Talia Brennan', 'talia@aic.example'],
      ['Owen Marchetti', 'owen@aic.example'],
      ['Lydia Sato', 'lydia@aic.example'],
    ] as const;
    const adminIds: string[] = [];
    for (const [name, email] of admins) adminIds.push(await addUser(name, email, 'admin'));
    const leeId = adminIds[0];

    /* ---- brands and their Amazon connections ---- */
    const brandRows = copyTable('Admin: brands (admin-brands.html)').rows;
    const brandId: Record<string, string> = {};
    for (const [name, , ads] of brandRows) {
      const [b] = await db
        .insert(s.brands)
        .values({
          slug: slugify(name),
          name,
          initials: initials(name),
          accountType: name === 'Pipwell Baby' ? 'vendor' : 'seller',
          marketplace: 'amazon.com',
          region: 'na',
        })
        .returning({ id: s.brands.id });
      brandId[name] = b.id;
      if (ads === 'Connected' || ads === 'Failed') {
        const lastSync =
          ads === 'Connected' ? new Date(Date.now() - (4 + Math.floor(rand() * 6)) * 60_000) : addDays(today, 0);
        await db.insert(s.amazonConnections).values({
          brandId: b.id,
          status: ads === 'Connected' ? 'connected' : 'failed',
          profileId: String(3_000_000_000 + Math.floor(rand() * 900_000_000)),
          profileName: name + ' (US)',
          countryCode: 'US',
          currencyCode: 'USD',
          timezone: 'America/Los_Angeles',
          connectedBy: leeId,
          connectedAt: new Date('2026-09-15T12:00:00Z'),
          lastSyncAt: lastSync,
          lastGoodSyncAt: ads === 'Connected' ? lastSync : addDays(today, -1),
          lastError:
            ads === 'Failed' ? 'Amazon asked us to sign in again: the brand needs to reconnect Amazon Ads.' : null,
        });
      }
    }

    /* ---- brand teams ---- */
    const people = copyTable('Admin: users and roles (admin-users.html)').rows;
    const brandUsers: [string, string, string][] = [['Ana Ruiz', 'ana@haverly.example', 'Haverly Skin']];
    for (const [name, email, role, brand] of people) if (role === 'Brand') brandUsers.push([name, email, brand]);
    for (const [name, email, brand] of brandUsers) {
      const id = await addUser(name, email, 'brand');
      await db
        .insert(s.brandMembers)
        .values({ brandId: brandId[brand], userId: id, role: name === 'Ana Ruiz' ? 'owner' : 'member' });
    }

    /* ---- campaigns ---- */
    const campaignRows = copyTable('Admin: campaigns (admin-campaigns.html) / Chips').rows;
    const asinRows = copyTable('Admin: campaigns (admin-campaigns.html) / Link strings by campaign').rows;
    const setup = await getCommissionSetup();
    const campaignDefault = (brand: string, campaign: string) =>
      setup.defaults.find((d) => d.kind === 'campaign' && d.campaign === campaign) ??
      setup.defaults.find((d) => d.kind === 'brand' && d.brand === brand);
    const PHOTOS: Record<string, string> = {
      'Winter glow': 'products/product-amber-dropper.jpg',
      'Holiday sets': 'products/product-serum-gift-set.jpg',
      'Retinol launch': 'products/product-frosted-jar.jpg',
      'Morning routine': 'products/product-capsule-bottle.jpg',
      'Spring reset': 'products/product-capsule-bottle.jpg',
    };
    const PRODUCTS: Record<string, [string, string]> = {
      'Winter glow': ['Vitamin C serum', 'Serums'],
      'Holiday sets': ['Vitamin C serum holiday set', 'Gift sets'],
      'Retinol launch': ['Retinol night cream', 'Night care'],
      'Morning routine': ['Greens powder', 'Daily wellness'],
      'Spring reset': ['Gut health blend', 'Daily wellness'],
      'Cozy corners': ['Chunky knit throw', 'Living room'],
      'Holiday baking': ['Enamel bundt pan', 'Bakeware'],
      'Cast iron basics': ['10-inch cast iron skillet', 'Cookware'],
      'Calm paws': ['Calming chews for dogs', 'Dog care'],
      'Curl care': ['Curl defining cream', 'Curl care'],
      'Summer shine': ['Shine serum', 'Styling'],
      'First foods': ['Silicone weaning set', 'Feeding'],
      'Fresh start': ['Resistance band set', 'Training'],
      'Winter blends': ['Spiced chai loose leaf', 'Tea'],
    };
    const campaignId: Record<string, string> = {};
    const campaignInfo: Record<
      string,
      {
        brand: string;
        starts: string;
        ends: string | null;
        asin: string;
        aa: string;
        price: number;
        rates: Record<Placement, number>;
      }
    > = {};
    for (const [name, brand, , starts, ends, , , status] of campaignRows) {
      const asinRow = asinRows.find((r) => r[0] === name);
      const asin =
        asinRow?.[1] ??
        'B0' +
          Math.floor(rand() * 36 ** 8)
            .toString(36)
            .toUpperCase()
            .padStart(8, '0');
      const aa = asinRow?.[2] ?? String(588_000_000 + Math.floor(rand() * 3_000_000));
      // only campaigns the stand-in gave their own rates keep them; the rest follow their brand's rules
      const own = setup.defaults.find((x) => x.kind === 'campaign' && x.campaign === name);
      const d = campaignDefault(brand, name);
      const rates = {
        manychat: bps(d?.rates.mc ?? 10),
        'link-in-bio': bps(d?.rates.lib ?? 8),
        'facebook-bio-button': bps(d?.rates.fb ?? 8),
      } as Record<Placement, number>;
      const [product, line] = PRODUCTS[name] ?? [name + ' product', 'Range'];
      const [c] = await db
        .insert(s.campaigns)
        .values({
          brandId: brandId[brand],
          slug: slugify(name),
          name,
          productName: product,
          productLine: line,
          productAsin: asin,
          productUrl: 'https://www.amazon.com/dp/' + asin,
          productImageKey: PHOTOS[name] ?? null,
          brief: `Show ${product.toLowerCase()} in your own routine. Keep it honest: what you use it for and what changed.`,
          dos: [
            'Show the product in use',
            'Say what you actually liked',
            'Put your link where your audience looks first',
          ],
          donts: ['No medical claims', 'No discount codes that Amazon doesn’t run', 'Don’t edit the tracking link'],
          deliverables: ['2 short videos a month', '1 story set a week while the campaign runs'],
          startsOn: dayOf(starts),
          endsOn: dayOf(ends),
          status: status === 'Draft' ? 'draft' : 'active',
          rateManychatBps: own ? rates.manychat : null,
          rateLinkInBioBps: own ? rates['link-in-bio'] : null,
          rateFbBioBps: own ? rates['facebook-bio-button'] : null,
          rateManychatGrowthBps: own ? rates.manychat : null,
          aaCampaignId: aa,
          createdBy: leeId,
        })
        .returning({ id: s.campaigns.id });
      campaignId[name] = c.id;
      campaignInfo[name] = {
        brand,
        starts: dayOf(starts),
        ends: dayOf(ends),
        asin,
        aa,
        price: 1800 + Math.floor(rand() * 3200),
        rates,
      };
    }

    /* ---- commission rules: the platform default, each brand's default, and the creators' own ---- */
    await db.insert(s.commissionRules).values({
      effectiveFrom: '2026-01-01',
      rateManychatBps: 1000,
      rateLinkInBioBps: 800,
      rateFbBioBps: 600,
      rateManychatGrowthBps: 1000,
      note: 'Platform default',
      createdBy: leeId,
    });
    for (const d of setup.defaults.filter((x) => x.kind === 'brand')) {
      if (!brandId[d.brand]) continue;
      await db.insert(s.commissionRules).values({
        brandId: brandId[d.brand],
        effectiveFrom: dateOf(d.effectiveFrom),
        rateManychatBps: bps(d.rates.mc),
        rateLinkInBioBps: bps(d.rates.lib),
        rateFbBioBps: bps(d.rates.fb),
        rateManychatGrowthBps: bps(d.rates.mc),
        retainerCents: Math.round(d.rates.ret * 100),
        createdBy: leeId,
      });
    }

    /* ---- creators, their accounts, placements and campaigns ---- */
    const extra = copyTable('Admin: creators (admin-creators.html) / All, page 1').rows;
    const creatorId: Record<string, string> = {};
    const strength: Record<string, number> = {};
    const topNames = new Set(extra.map((r) => r[1]));
    const placementsOf: Record<string, Placement[]> = {};
    for (const c of setup.creators) {
      const name = c.name;
      if (creatorId[name]) continue;
      const email = name === 'Imani Brooks' ? 'imani@mail.example' : slugify(name).replace(/-/g, '.') + '@mail.example';
      const photo = name === 'Imani Brooks' ? 'creators/creator-gimbal-grey-square.jpg' : undefined;
      const userId = await addUser(name, email, 'creator', photo);
      const listed = extra.find((r) => r[1] === name);
      const places: Placement[] = listed
        ? (listed[6]
            .split(', ')
            .map((p) =>
              p === 'ManyChat' ? 'manychat' : p === 'Link-in-bio' ? 'link-in-bio' : 'facebook-bio-button',
            ) as Placement[])
        : (pick([
            ['manychat', 'link-in-bio', 'facebook-bio-button'],
            ['manychat', 'link-in-bio', 'facebook-bio-button'],
            ['manychat', 'link-in-bio'],
            ['link-in-bio', 'facebook-bio-button'],
            ['manychat'],
          ]) as Placement[]);
      const [row] = await db
        .insert(s.creators)
        .values({
          userId,
          slug: slugify(name),
          name,
          email,
          handle: c.handle,
          photoKey: photo ?? null,
          status: 'active',
          payoutMethod: rand() < 0.7 ? 'paypal' : 'bank',
          payoutEmail: email,
        })
        .returning({ id: s.creators.id });
      creatorId[name] = row.id;
      placementsOf[name] = places;
      strength[name] = topNames.has(name) ? 2.2 + rand() * 1.6 : 0.25 + rand() ** 2 * 1.9;
      await db.insert(s.creatorPlacements).values(places.map((p) => ({ creatorId: row.id, placement: p })));
    }

    // who is on which campaign: the roster, plus the cross-brand campaigns the admin creators table lists
    const enrol = new Map<string, Set<string>>();
    const add = (creator: string, campaign: string) => {
      if (!creatorId[creator] || !campaignId[campaign]) return;
      if (!enrol.has(creator)) enrol.set(creator, new Set());
      enrol.get(creator)!.add(campaign);
    };
    setup.creators.forEach((c) => add(c.name, c.campaign));
    extra.forEach((r) => r[5].split(', ').forEach((camp) => add(r[1], camp)));

    for (const o of setup.overrides) {
      const cid = creatorId[o.creator];
      if (!cid) continue;
      // rates are per campaign: the creator's own rates go on their first campaign with the brand
      const firstCampaign = [...(enrol.get(o.creator) ?? [])][0];
      const brand = firstCampaign ? campaignInfo[firstCampaign].brand : null;
      if (!brand) continue;
      await db.insert(s.commissionRules).values({
        brandId: brandId[brand],
        campaignId: campaignId[firstCampaign],
        creatorId: cid,
        effectiveFrom: dateOf(o.effectiveFrom),
        rateManychatBps: bps(o.rates.mc),
        rateLinkInBioBps: bps(o.rates.lib),
        rateFbBioBps: bps(o.rates.fb),
        rateManychatGrowthBps: bps(o.rates.mc),
        retainerCents: Math.round(o.rates.ret * 100),
        createdBy: leeId,
      });
    }

    /* ---- enrolments, tracking links and the daily figures ---- */
    let links = 0;
    let metricRows = 0;
    const batch: (typeof s.linkDailyMetrics.$inferInsert)[] = [];
    const flush = async () => {
      while (batch.length) {
        await db.insert(s.linkDailyMetrics).values(batch.splice(0, 1000));
      }
    };
    for (const [creator, camps] of enrol) {
      for (const camp of camps) {
        const info = campaignInfo[camp];
        const cid = creatorId[creator];
        const adgroup = slugify(creator).slice(0, 40);
        const joined = new Date(info.starts + 'T12:00:00Z');
        await db.insert(s.campaignCreators).values({
          campaignId: campaignId[camp],
          creatorId: cid,
          status: 'active',
          aaAdgroupId: adgroup,
          invitedAt: addDays(joined, -5),
          joinedAt: addDays(joined, -2),
        });
        for (const placement of placementsOf[creator]) {
          const creative = PLACEMENT_CODE[placement];
          const url =
            `https://www.amazon.com/dp/${info.asin}?maas=maas_adg_api_${info.aa}_static_9_131&ref_=aa_maas` +
            `&aa_campaignid=${info.aa}&aa_adgroupid=${adgroup}&aa_creativeid=${creative}`;
          const [link] = await db
            .insert(s.trackingLinks)
            .values({
              brandId: brandId[info.brand],
              campaignId: campaignId[camp],
              creatorId: cid,
              placement,
              url,
              aaCampaignId: info.aa,
              aaAdgroupId: adgroup,
              aaCreativeId: creative,
              publisherId: 'aic-organic',
              source: 'api',
              createdAt: joined,
            })
            .returning({ id: s.trackingLinks.id });
          links++;

          // the days this link has been live, inside the last 150 days
          const from = new Date(Math.max(joined.getTime(), addDays(today, -150).getTime()));
          const until = new Date(
            Math.min(yesterday.getTime(), new Date((info.ends ?? iso(yesterday)) + 'T00:00:00Z').getTime()),
          );
          const days: { day: Date; clicks: number }[] = [];
          for (let d = new Date(from.toISOString().slice(0, 10) + 'T00:00:00Z'); d <= until; d = addDays(d, 1)) {
            const weekday = d.getUTCDay();
            const week = weekday === 0 || weekday === 6 ? 1.25 : 1;
            const ramp = Math.min(1, (d.getTime() - joined.getTime()) / (10 * 86_400_000) + 0.3);
            const lambda = 34 * strength[creator] * PLACEMENT_WEIGHT[placement] * week * ramp * (0.75 + rand() * 0.5);
            days.push({ day: d, clicks: Math.max(0, Math.round(lambda)) });
          }
          const lifetime = days.reduce((t, x) => t + x.clicks, 0);
          const masked = lifetime < 10;
          for (const { day, clicks } of days) {
            const age = Math.round((today.getTime() - day.getTime()) / 86_400_000);
            // what Amazon has reported so far for a day still inside its 14-day window
            const reported = age >= 15 ? 1 : 0.35 + 0.65 * (age / 15);
            const purchasesAll = clicks * (0.045 + rand() * 0.035);
            const purchases = Math.round(purchasesAll * reported);
            const units = Math.round(purchases * (1 + rand() * 0.25));
            const sales = units * info.price;
            batch.push({
              linkId: link.id,
              day: iso(day),
              clicks: masked ? 0 : clicks,
              detailPageViews: masked ? 0 : Math.round(clicks * (0.55 + rand() * 0.15)),
              addToCarts: masked ? 0 : Math.round(clicks * (0.12 + rand() * 0.06) * reported),
              purchases: masked ? 0 : purchases,
              unitsSold: masked ? 0 : units,
              salesCents: masked ? 0 : sales,
              totalDetailPageViews: masked ? 0 : Math.round(clicks * 0.75),
              totalAddToCarts: masked ? 0 : Math.round(clicks * 0.17 * reported),
              totalPurchases: masked ? 0 : Math.round(purchases * 1.15),
              totalUnitsSold: masked ? 0 : Math.round(units * 1.15),
              totalSalesCents: masked ? 0 : Math.round(sales * 1.15),
              masked,
            });
            metricRows++;
          }
          if (batch.length >= 5000) await flush();
        }
      }
    }
    await flush();

    /* ---- applications and access requests ---- */
    const apps = copyTable('Admin: applications (admin-applications.html) / Chips').rows;
    for (const [name, handle, accounts, placements, applied, , status] of apps) {
      const first = accounts.split(', ')[0] ?? 'Instagram';
      await db.insert(s.applications).values({
        fullName: name,
        email: slugify(name).replace(/-/g, '.') + '@mail.example',
        platform: first.startsWith('Facebook') ? 'facebook' : 'instagram',
        handle: handle.replace(/^@/, ''),
        placements: placements
          .split(', ')
          .map((p) =>
            p === 'ManyChat' ? 'manychat' : p === 'Link-in-bio' ? 'link-in-bio' : 'facebook-bio-button',
          ) as Placement[],
        status:
          status === 'Under review'
            ? 'under-review'
            : status === 'Approved'
              ? 'approved'
              : status === 'Declined'
                ? 'declined'
                : 'new',
        createdAt: new Date(dayOf(applied) + 'T15:00:00Z'),
      });
    }
    await db.insert(s.accessRequests).values([
      {
        name: 'Priya Sandhu',
        workEmail: 'priya@larkspurcandles.example',
        companyName: 'Larkspur Candles',
        kind: 'brand',
        brandRegistry: 'enrolled',
      },
      {
        name: 'Dom Feeney',
        workEmail: 'dom@northbeamagency.example',
        companyName: 'Northbeam Agency',
        kind: 'agency',
        brandRegistry: 'not-sure',
      },
    ]);

    await db.insert(s.reportRecipients).values([
      { brandId: brandId['Haverly Skin'], email: 'ana@haverly.example' },
      { brandId: brandId['Haverly Skin'], email: 'nathan@haverlyskin.example' },
    ]);

    console.log(
      `Seeded: ${admins.length} admins, ${brandUsers.length} brand users, ${Object.keys(creatorId).length} creators, ` +
        `${brandRows.length} brands, ${campaignRows.length} campaigns, ${links} tracking links, ${metricRows} daily rows, ` +
        `${apps.length} applications.`,
    );
    console.log(
      'Every seeded account signs in with ' +
        (process.env.SEED_PASSWORD ? 'SEED_PASSWORD.' : 'aic-local-2026 (this machine only).'),
    );
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack : e);
  process.exit(1);
});
