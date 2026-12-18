/* Test worlds for the money tests: each call makes its own brand, campaign, creators and links (random suffixes), so
   tests never share rows. Rows are written through the app's own database handle (lib/server/db), which the test
   setup points at the run's test database. */
import { and, eq, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { MoneySettings } from '@/lib/server/money/config';
import type { Placement } from '@/lib/server/money/rules';
import { db } from '@/lib/server/db';
import type { Viewer } from '@/lib/server/viewer';
import { uid } from '../support/db';

export const SETTINGS: MoneySettings = { base: 'promoted', lockAfterDays: 14, timezone: 'UTC' };
export const PLACEMENTS: Placement[] = ['manychat', 'manychat-growth', 'link-in-bio', 'facebook-bio-button'];
const CODE: Record<Placement, string> = {
  manychat: 'mc',
  'link-in-bio': 'lib',
  'facebook-bio-button': 'fb',
  'manychat-growth': 'mcg',
};

export async function closeDb() {
  await db().$client.end();
}

export async function makeUser(role: 'admin' | 'brand' | 'creator', name = 'Person'): Promise<Viewer> {
  const id = uid() + uid();
  const [u] = await db()
    .insert(s.users)
    .values({ name, email: `${role}-${id}@test.example`, role, emailVerified: true })
    .returning({ id: s.users.id, email: s.users.email });
  return {
    userId: u.id,
    sessionId: 'test',
    role,
    name,
    email: u.email,
    image: null,
    brandIds: [],
    creatorId: null,
  };
}

export interface World {
  brandId: string;
  campaignId: string;
  creators: { id: string; userId: string; name: string; links: Record<Placement, string> }[];
}

/** a brand with a default rule (10% / 8% / 6% unless told otherwise), one campaign, and creators with a link per
    placement */
export async function makeWorld(
  opts: {
    creators?: number;
    names?: string[];
    brandName?: string;
    /** ManyChat, link-in-bio, Facebook bio button and (default: the ManyChat rate) ManyChat growth, in bps */
    brandRule?: [number, number, number, number?] | null;
    /** the campaign's own rates; left out, the campaign follows the brand's rules (null rates) */
    campaignRates?: [number, number, number, number?];
    /** enrol each creator on the campaign, active since 2020 (default true): retainers need it */
    enrol?: boolean;
  } = {},
): Promise<World> {
  const id = uid() + uid();
  const [brand] = await db()
    .insert(s.brands)
    .values({ slug: 'b-' + id, name: opts.brandName ?? 'Brand ' + id, initials: 'BR' })
    .returning({ id: s.brands.id });
  if (opts.brandRule !== null) {
    const [mc, lib, fb, growth = mc] = opts.brandRule ?? [1000, 800, 600];
    await db().insert(s.commissionRules).values({
      brandId: brand.id,
      effectiveFrom: '2020-01-01',
      rateManychatBps: mc,
      rateLinkInBioBps: lib,
      rateFbBioBps: fb,
      rateManychatGrowthBps: growth,
    });
  }
  const cr = opts.campaignRates ?? null;
  const [campaign] = await db()
    .insert(s.campaigns)
    .values({
      brandId: brand.id,
      slug: 'c-' + id,
      name: 'Campaign ' + id,
      productName: 'Product',
      startsOn: '2020-01-01',
      aaCampaignId: 'aa-' + id,
      rateManychatBps: cr ? cr[0] : null,
      rateLinkInBioBps: cr ? cr[1] : null,
      rateFbBioBps: cr ? cr[2] : null,
      rateManychatGrowthBps: cr ? (cr[3] ?? cr[0]) : null,
    })
    .returning({ id: s.campaigns.id });
  const count = opts.names?.length ?? opts.creators ?? 1;
  const creators: World['creators'] = [];
  for (let i = 0; i < count; i++) {
    const name = opts.names?.[i] ?? `Creator ${i + 1} ${id}`;
    const cid = uid() + uid();
    const user = await makeUser('creator', name);
    const [c] = await db()
      .insert(s.creators)
      .values({ userId: user.userId, slug: 'cr-' + cid, name, email: `cr-${cid}@test.example`, status: 'active' })
      .returning({ id: s.creators.id });
    const links = {} as Record<Placement, string>;
    for (const p of PLACEMENTS) {
      const [l] = await db()
        .insert(s.trackingLinks)
        .values({
          brandId: brand.id,
          campaignId: campaign.id,
          creatorId: c.id,
          placement: p,
          url: 'https://www.amazon.com/dp/B000TEST',
          aaCampaignId: 'aa-' + id,
          aaAdgroupId: 'ag-' + cid,
          aaCreativeId: CODE[p],
        })
        .returning({ id: s.trackingLinks.id });
      links[p] = l.id;
    }
    if (opts.enrol !== false) await enrol(campaign.id, c.id);
    creators.push({ id: c.id, userId: user.userId, name, links });
  }
  return { brandId: brand.id, campaignId: campaign.id, creators };
}

/** a creator on a campaign (active, joined in 2020 unless told otherwise) */
export async function enrol(
  campaignId: string,
  creatorId: string,
  opts: { status?: 'invited' | 'active' | 'declined' | 'removed'; joinedAt?: Date | null } = {},
) {
  await db()
    .insert(s.campaignCreators)
    .values({
      campaignId,
      creatorId,
      status: opts.status ?? 'active',
      aaAdgroupId: 'ag-' + uid() + uid(),
      joinedAt: opts.joinedAt === undefined ? new Date('2020-01-01T12:00:00Z') : opts.joinedAt,
    })
    .onConflictDoUpdate({
      target: [s.campaignCreators.campaignId, s.campaignCreators.creatorId],
      set: {
        status: opts.status ?? 'active',
        joinedAt: opts.joinedAt === undefined ? new Date('2020-01-01T12:00:00Z') : opts.joinedAt,
      },
    });
}

/** a second campaign for a world's brand (its own rates, or following the brand) */
export async function addCampaign(
  brandId: string,
  opts: { rates?: [number, number, number]; startsOn?: string; endsOn?: string | null } = {},
): Promise<string> {
  const id = uid() + uid();
  const [c] = await db()
    .insert(s.campaigns)
    .values({
      brandId,
      slug: 'c-' + id,
      name: 'Campaign ' + id,
      productName: 'Product',
      startsOn: opts.startsOn ?? '2020-01-01',
      endsOn: opts.endsOn ?? null,
      aaCampaignId: 'aa-' + id,
      rateManychatBps: opts.rates ? opts.rates[0] : null,
      rateLinkInBioBps: opts.rates ? opts.rates[1] : null,
      rateFbBioBps: opts.rates ? opts.rates[2] : null,
      rateManychatGrowthBps: opts.rates ? opts.rates[0] : null,
    })
    .returning({ id: s.campaigns.id });
  return c.id;
}

/** one tracking link for a creator on a campaign */
export async function addLink(
  brandId: string,
  campaignId: string,
  creatorId: string,
  placement: Placement,
): Promise<string> {
  const [l] = await db()
    .insert(s.trackingLinks)
    .values({
      brandId,
      campaignId,
      creatorId,
      placement,
      url: 'https://www.amazon.com/dp/B000TEST',
      aaCampaignId: 'aa-' + campaignId,
      aaAdgroupId: 'ag-' + uid() + uid(),
      aaCreativeId: CODE[placement],
    })
    .returning({ id: s.trackingLinks.id });
  return l.id;
}

/** a creator's terms for one campaign (brand + campaign + creator), with an optional retainer */
export async function creatorCampaignRule(
  brandId: string,
  campaignId: string,
  creatorId: string,
  effectiveFrom: string,
  rates: [number, number, number],
  retainerCents = 0,
) {
  await db().insert(s.commissionRules).values({
    brandId,
    campaignId,
    creatorId,
    effectiveFrom,
    rateManychatBps: rates[0],
    rateLinkInBioBps: rates[1],
    rateFbBioBps: rates[2],
    rateManychatGrowthBps: rates[0],
    retainerCents,
  });
}

/** one link's sales on a day (total = brand halo included; defaults to sales) */
export async function sale(linkId: string, day: string, cents: number, totalCents = cents) {
  await db()
    .insert(s.linkDailyMetrics)
    .values({ linkId, day, clicks: 10, purchases: 1, unitsSold: 1, salesCents: cents, totalSalesCents: totalCents })
    .onConflictDoUpdate({
      target: [s.linkDailyMetrics.linkId, s.linkDailyMetrics.day],
      set: { salesCents: cents, totalSalesCents: totalCents },
    });
}

export async function creatorRule(
  brandId: string,
  creatorId: string,
  effectiveFrom: string,
  rates: [number, number, number],
  retainerCents = 0,
) {
  await db().insert(s.commissionRules).values({
    brandId,
    creatorId,
    effectiveFrom,
    rateManychatBps: rates[0],
    rateLinkInBioBps: rates[1],
    rateFbBioBps: rates[2],
    rateManychatGrowthBps: rates[0],
    retainerCents,
  });
}

/** a campaign's dated default (brand + campaign, no creator); a retainer on it is never paid */
export async function campaignRule(
  brandId: string,
  campaignId: string,
  effectiveFrom: string,
  rates: [number, number, number],
  retainerCents = 0,
) {
  await db().insert(s.commissionRules).values({
    brandId,
    campaignId,
    effectiveFrom,
    rateManychatBps: rates[0],
    rateLinkInBioBps: rates[1],
    rateFbBioBps: rates[2],
    rateManychatGrowthBps: rates[0],
    retainerCents,
  });
}

export async function statementOf(creatorId: string, brandId: string, month: string) {
  const [row] = await db()
    .select()
    .from(s.statements)
    .where(
      and(
        eq(s.statements.creatorId, creatorId),
        eq(s.statements.brandId, brandId),
        eq(s.statements.month, month + '-01'),
      ),
    )
    .limit(1);
  if (!row) return null;
  const lines = await db()
    .select({
      placement: s.statementLines.placement,
      rateBps: s.statementLines.rateBps,
      baseCents: s.statementLines.baseCents,
      amountCents: s.statementLines.amountCents,
    })
    .from(s.statementLines)
    .where(eq(s.statementLines.statementId, row.id))
    .orderBy(s.statementLines.placement, sql`${s.statementLines.rateBps} desc`);
  return { ...row, lines };
}

export async function auditRows(entityId: string) {
  return db().select().from(s.auditLog).where(eq(s.auditLog.entityId, entityId)).orderBy(s.auditLog.id);
}

/** Drizzle wraps Postgres errors ("Failed query: ..."); the database's own message is on the cause */
export async function refusedByDb(q: PromiseLike<unknown>): Promise<string> {
  try {
    await q;
  } catch (e) {
    const err = e as { message?: string; cause?: { message?: string } };
    return err.cause?.message ?? err.message ?? '';
  }
  throw new Error('expected the database to refuse this');
}
