/* AIC Creator Platform: the 2,000-creator load (slice 11). Run after db:seed on a scratch local database, never on
   development data or a hosted one:

     DATABASE_URL=<local>/aic_scale npm run db:migrate && npm run db:seed && SCALE_CREATORS=2000 npm run db:scale

   Tops the seeded world up to SCALE_CREATORS creators (default 2,000). Each new creator joins one or two live
   campaigns with one to three placements and gets a link per placement with up to 120 days of figures, shaped like
   the main seed's (Amazon's 14-day reporting window, masked tags under 10 clicks). They have no sign-in account: the
   load is about the admin and brand screens. Then run db:meta and db:statements so Media and the statements carry
   the same load. */
import { sql } from 'drizzle-orm';
import { createDb } from '../client';
import * as s from '../schema';

type Placement = (typeof s.PLACEMENTS)[number];

const URL_ = process.env.DATABASE_URL ?? '';
const host = URL_ ? new URL(URL_).hostname : '';
if (!URL_ || (host !== '127.0.0.1' && host !== 'localhost')) {
  console.error('db:scale runs against a local scratch database only.');
  process.exit(1);
}
const TARGET = Number(process.env.SCALE_CREATORS ?? 2000);
const DAY = 86_400_000;

function rng(seed: number) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20261210);
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
const iso = (d: Date) => d.toISOString().slice(0, 10);

const FIRST = [
  'Ava',
  'Maya',
  'Noah',
  'Leo',
  'Zara',
  'Iris',
  'Theo',
  'Nina',
  'Omar',
  'Ruby',
  'Jade',
  'Kai',
  'Lena',
  'Milo',
  'Sana',
  'Eli',
];
const LAST = [
  'Hart',
  'Cole',
  'Reyes',
  'Park',
  'Okafor',
  'Silva',
  'Nguyen',
  'Ross',
  'Khan',
  'Moreau',
  'Bauer',
  'Lind',
  'Costa',
  'Ward',
];
const CREATIVE: Record<Placement, string> = {
  manychat: 'mc',
  'link-in-bio': 'lib',
  'facebook-bio-button': 'fbb',
  'manychat-growth': 'mcg',
};

async function main() {
  const { db, client } = createDb(URL_, { max: 2 });
  try {
    const [{ n }] = (await db.execute(sql`select count(*)::int as n from creators`)) as unknown as { n: number }[];
    const toAdd = Math.max(0, TARGET - n);
    if (!toAdd) {
      console.log(`Already ${n} creators; nothing to add.`);
      return;
    }
    const camps = (await db.execute(sql`
      select c.id, c.brand_id, c.aa_campaign_id, c.starts_on::text as starts_on, c.ends_on::text as ends_on,
        c.product_url
      from campaigns c join brands b on b.id = c.brand_id
      where c.status = 'active' and b.archived_at is null`)) as unknown as {
      id: string;
      brand_id: string;
      aa_campaign_id: string;
      starts_on: string;
      ends_on: string | null;
      product_url: string | null;
    }[];
    if (!camps.length) throw new Error('No live campaigns: run db:seed first.');

    const today = new Date(iso(new Date()) + 'T00:00:00Z');
    const yesterday = new Date(today.getTime() - DAY);
    let links = 0;
    let rows = 0;
    const metrics: (typeof s.linkDailyMetrics.$inferInsert)[] = [];
    const flush = async (all = false) => {
      // 4,000 rows of 14 values stay under Postgres's 65,535 parameters per statement
      while (metrics.length >= (all ? 1 : 4000)) await db.insert(s.linkDailyMetrics).values(metrics.splice(0, 4000));
    };

    for (let i = 0; i < toAdd; i++) {
      const name = pick(FIRST) + ' ' + pick(LAST);
      const slug = 'scale-' + (n + i + 1) + '-' + name.toLowerCase().replace(/[^a-z]+/g, '-');
      const places = pick<Placement[]>([
        ['manychat', 'link-in-bio', 'facebook-bio-button'],
        ['manychat', 'link-in-bio'],
        ['link-in-bio'],
        ['manychat'],
        ['link-in-bio', 'facebook-bio-button'],
      ]);
      const [c] = await db
        .insert(s.creators)
        .values({
          slug,
          name,
          email: slug + '@scale.example',
          handle: slug.replace(/-/g, ''),
          status: 'active',
          payoutMethod: 'paypal',
          payoutEmail: slug + '@scale.example',
        })
        .returning({ id: s.creators.id });
      await db.insert(s.creatorPlacements).values(places.map((p) => ({ creatorId: c.id, placement: p })));
      const strength = 0.2 + rand() ** 2 * 2.2;
      const mine = rand() < 0.3 ? [pick(camps), pick(camps)] : [pick(camps)];
      for (const camp of new Set(mine)) {
        const adgroup = slug.slice(0, 40);
        const joined = new Date(
          Math.max(Date.parse(camp.starts_on + 'T12:00:00Z'), today.getTime() - (20 + rand() * 110) * DAY),
        );
        await db.insert(s.campaignCreators).values({
          campaignId: camp.id,
          creatorId: c.id,
          status: 'active',
          aaAdgroupId: adgroup,
          invitedAt: new Date(joined.getTime() - 5 * DAY),
          joinedAt: new Date(joined.getTime() - 2 * DAY),
        });
        for (const placement of places) {
          const creative = CREATIVE[placement];
          const [link] = await db
            .insert(s.trackingLinks)
            .values({
              brandId: camp.brand_id,
              campaignId: camp.id,
              creatorId: c.id,
              placement,
              url:
                `https://www.amazon.com/dp/B0SCALE${i}?ref_=aa_maas&aa_campaignid=${camp.aa_campaign_id}` +
                `&aa_adgroupid=${adgroup}&aa_creativeid=${creative}`,
              aaCampaignId: camp.aa_campaign_id,
              aaAdgroupId: adgroup,
              aaCreativeId: creative,
              publisherId: 'aic-organic',
              source: 'api',
              createdAt: joined,
            })
            .returning({ id: s.trackingLinks.id });
          links++;
          const until = Math.min(
            yesterday.getTime(),
            camp.ends_on ? Date.parse(camp.ends_on + 'T00:00:00Z') : Infinity,
          );
          const days: { day: Date; clicks: number }[] = [];
          for (let d = new Date(iso(joined) + 'T00:00:00Z'); d.getTime() <= until; d = new Date(d.getTime() + DAY)) {
            const week = d.getUTCDay() === 0 || d.getUTCDay() === 6 ? 1.25 : 1;
            days.push({ day: d, clicks: Math.max(0, Math.round(18 * strength * week * (0.7 + rand() * 0.6))) });
          }
          const masked = days.reduce((t, x) => t + x.clicks, 0) < 10;
          for (const { day, clicks } of days) {
            const age = Math.round((today.getTime() - day.getTime()) / DAY);
            const reported = age >= 15 ? 1 : 0.35 + 0.65 * (age / 15);
            const purchases = Math.round(clicks * (0.045 + rand() * 0.035) * reported);
            const units = Math.round(purchases * (1 + rand() * 0.25));
            const sales = units * 2899;
            metrics.push({
              linkId: link.id,
              day: iso(day),
              clicks: masked ? 0 : clicks,
              detailPageViews: masked ? 0 : Math.round(clicks * 0.6),
              addToCarts: masked ? 0 : Math.round(clicks * 0.14 * reported),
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
            rows++;
          }
          await flush();
        }
      }
      if ((i + 1) % 250 === 0) console.log(`  ${i + 1} of ${toAdd} creators`);
    }
    await flush(true);
    console.log(`Added ${toAdd} creators (${n + toAdd} in all), ${links} links, ${rows} daily rows.`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
