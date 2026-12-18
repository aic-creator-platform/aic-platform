/* AIC Creator Platform: self-service tracking links. A creator on a campaign gets one link per placement they use,
   made from the brand's Amazon template tag:

     aa_campaignid = the campaign's aaCampaignId, aa_adgroupid = the enrolment's aaAdgroupId,
     aa_creativeid = the placement ('mc', 'lib', 'fb')

   ensureLinks() is the one entry point (called when a creator saves their placements and when
   they accept a campaign invite). It takes the caller's transaction or the database handle, and is safe to call any
   number of times: a link is never changed once made, and the unique tag constraint makes a second insert a no-op.

   - Brand not connected to Amazon Ads (or no profile chosen yet): nothing is made; the answer says it's waiting.
     When the brand finishes connecting, ensureBrandLinks() makes every waiting link.
   - Live mode inside a transaction: the Amazon call is never made while the caller's transaction is open; a job
     ('amazon.links') is queued in that transaction instead and makes the links once it commits.
   - Everywhere else the links are made at once. */
import 'server-only';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import { amazonConnections, brands, campaignCreators, campaigns, creatorPlacements, trackingLinks } from '@/db/schema';
import { audit } from '../audit';
import { db } from '../db';
import { enqueue } from '../jobs';
import { getSetting } from '../settings';
import type { Viewer } from '../viewer';
import { AmazonError, type AmazonClient, type AmazonPublisher, type Placement, type TemplateTag } from './client';
import { resolveAdvertiser } from './advertisers';
import { MOCK_PUBLISHERS } from './mock';
import { amazonClient } from './provider';
import { buildCreatorLink, TagError } from './tags';
import { withSession } from './tokens';
import { linkPlacements } from '@/lib/placements';

/** aa_creativeid per placement (the seed data uses the same codes) */
export const PLACEMENT_CODE: Record<Placement, string> = {
  manychat: 'mc',
  'link-in-bio': 'lib',
  'facebook-bio-button': 'fb',
  'manychat-growth': 'mcg',
};

/** the one sentence a screen shows when Amazon fails; Amazon's own words go to the server log only */
export const AMAZON_LINK_FAILED = "Amazon couldn't make the link right now.";

export type EnsureLinksStatus =
  | 'ready'
  | 'queued'
  | 'waiting-for-amazon'
  | 'waiting-for-publisher'
  | 'not-active'
  | 'no-placements'
  | 'no-product-url'
  | 'not-found'
  | 'invalid'
  | 'amazon-error';

export interface EnsureLinksResult {
  status: EnsureLinksStatus;
  /** one plain sentence for the screen */
  message: string;
  /** links made by this call */
  created: number;
  /** every link the creator has on this campaign */
  links: { id: string; placement: Placement; url: string; endedAt: Date | null }[];
  /** placements still without a link */
  waiting: Placement[];
}

type Q = Db | Tx;
type Actor = Pick<Viewer, 'userId' | 'role'> | null;

export interface EnsureLinksOptions {
  client?: AmazonClient;
  /** who caused it, for the audit log (null: the system) */
  actor?: Actor;
  /** template tags already fetched in this run, by brand and publisher (ensureBrandLinks shares one) */
  templates?: Map<string, TemplateTag>;
}

const isTransaction = (q: Q) => typeof (q as { rollback?: unknown }).rollback === 'function';

async function linksOf(q: Q, campaignId: string, creatorId: string): Promise<EnsureLinksResult['links']> {
  return q
    .select({
      id: trackingLinks.id,
      placement: trackingLinks.placement,
      url: trackingLinks.url,
      endedAt: trackingLinks.endedAt,
    })
    .from(trackingLinks)
    .where(and(eq(trackingLinks.campaignId, campaignId), eq(trackingLinks.creatorId, creatorId)));
}

export async function ensureLinks(
  q: Q,
  campaignId: string,
  creatorId: string,
  opts: EnsureLinksOptions = {},
): Promise<EnsureLinksResult> {
  const answer = async (
    status: EnsureLinksStatus,
    message: string,
    waiting: Placement[] = [],
    created = 0,
  ): Promise<EnsureLinksResult> => ({
    status,
    message,
    created,
    waiting,
    links: await linksOf(q, campaignId, creatorId),
  });

  const [row] = await q
    .select({
      enrolment: campaignCreators.status,
      aaAdgroupId: campaignCreators.aaAdgroupId,
      brandId: campaigns.brandId,
      campaignStatus: campaigns.status,
      aaCampaignId: campaigns.aaCampaignId,
      productUrl: campaigns.productUrl,
      brandName: brands.name,
      archivedAt: brands.archivedAt,
    })
    .from(campaignCreators)
    .innerJoin(campaigns, eq(campaigns.id, campaignCreators.campaignId))
    .innerJoin(brands, eq(brands.id, campaigns.brandId))
    .where(and(eq(campaignCreators.campaignId, campaignId), eq(campaignCreators.creatorId, creatorId)))
    .limit(1);
  if (!row) return answer('not-found', 'The creator is not on this campaign.');
  if (row.enrolment !== 'active' || row.campaignStatus === 'archived' || row.archivedAt) {
    return answer('not-active', 'Links are made once the creator has joined an active campaign.');
  }

  // the placements chosen, and the growth link that comes with ManyChat
  const placements = linkPlacements(
    (
      await q
        .select({ p: creatorPlacements.placement })
        .from(creatorPlacements)
        .where(eq(creatorPlacements.creatorId, creatorId))
    ).map((r) => r.p),
  );
  if (!placements.length) return answer('no-placements', 'The creator hasn’t chosen their placements yet.');

  // a placement is covered by a live link in its slot (an imported console link counts: one live link per slot,
  // ended before a platform link replaces it) or by a tag already made for it (a tag can't be made twice)
  const existing = await q
    .select({
      id: trackingLinks.id,
      placement: trackingLinks.placement,
      campaignId: trackingLinks.campaignId,
      creatorId: trackingLinks.creatorId,
      endedAt: trackingLinks.endedAt,
      code: trackingLinks.aaCreativeId,
      a: trackingLinks.aaCampaignId,
      b: trackingLinks.aaAdgroupId,
    })
    .from(trackingLinks)
    .where(
      and(
        eq(trackingLinks.brandId, row.brandId),
        or(
          and(eq(trackingLinks.campaignId, campaignId), eq(trackingLinks.creatorId, creatorId)),
          and(eq(trackingLinks.aaCampaignId, row.aaCampaignId), eq(trackingLinks.aaAdgroupId, row.aaAdgroupId)),
        ),
      ),
    );
  // a creator who left and is back: the links they had end with them, and a tag can't be made twice, so theirs start
  // working again (unless another live link has taken the slot since)
  const back = existing.filter(
    (l) =>
      l.endedAt &&
      l.campaignId === campaignId &&
      l.creatorId === creatorId &&
      l.a === row.aaCampaignId &&
      l.b === row.aaAdgroupId &&
      placements.includes(l.placement) &&
      l.code === PLACEMENT_CODE[l.placement] &&
      !existing.some(
        (o) => !o.endedAt && o.campaignId === campaignId && o.creatorId === creatorId && o.placement === l.placement,
      ),
  );
  if (back.length) {
    await q
      .update(trackingLinks)
      .set({ endedAt: null })
      .where(
        inArray(
          trackingLinks.id,
          back.map((l) => l.id),
        ),
      );
    for (const l of back) l.endedAt = null;
  }
  const covered = (p: Placement) =>
    existing.some(
      (l) =>
        (l.campaignId === campaignId && l.creatorId === creatorId && l.placement === p && !l.endedAt) ||
        (l.a === row.aaCampaignId && l.b === row.aaAdgroupId && l.code === PLACEMENT_CODE[p]),
    );
  const missing = placements.filter((p) => !covered(p));
  if (!missing.length) return answer('ready', 'Every placement has its link.');
  if (!row.productUrl) {
    return answer('no-product-url', 'Add the campaign’s Amazon product page before links can be made.', missing);
  }

  const [conn] = await q
    .select({ status: amazonConnections.status, profileId: amazonConnections.profileId })
    .from(amazonConnections)
    .where(eq(amazonConnections.brandId, row.brandId))
    .limit(1);
  if (!conn || (conn.status !== 'connected' && conn.status !== 'failed') || !conn.profileId) {
    return answer(
      'waiting-for-amazon',
      `Links are made once ${row.brandName} connects Amazon Ads and chooses its advertiser profile.`,
      missing,
    );
  }

  const client = opts.client ?? amazonClient();
  if (client.mode === 'live' && isTransaction(q)) {
    const payload = { campaignId, creatorId };
    const queued = await q.execute(
      sql`select 1 from jobs where kind = 'amazon.links' and status = 'queued' and payload @> ${JSON.stringify(payload)}::jsonb limit 1`,
    );
    if (!(queued as unknown as unknown[]).length)
      await enqueue('amazon.links', payload, { tx: q as Tx, maxAttempts: 4 });
    return answer('queued', 'The links are being made with Amazon and show here in a few minutes.', missing);
  }

  const settings = await getSetting('amazon');
  // the growth link runs in ManyChat: without its own publisher it uses ManyChat's
  const publisherOf = (p: Placement) =>
    settings.publishers[p] ||
    (p === 'manychat-growth' ? settings.publishers.manychat : '') ||
    client.defaultPublisherId(p) ||
    null;
  const ready = missing.filter((p) => publisherOf(p));
  const noPublisher = missing.filter((p) => !publisherOf(p));
  if (!ready.length) {
    return answer(
      'waiting-for-publisher',
      'An AIC admin needs to choose the Amazon publisher for these placements in Settings.',
      missing,
    );
  }

  // the template tag for each publisher still needed (one Amazon call for all of them)
  const templates = opts.templates ?? new Map<string, TemplateTag>();
  const cacheKey = (pub: string) => row.brandId + ':' + pub;
  const needed = [...new Set(ready.map((p) => publisherOf(p)!))].filter((pub) => !templates.has(cacheKey(pub)));
  if (needed.length) {
    let tags: TemplateTag[] | null;
    try {
      tags = await withSession(
        row.brandId,
        async (s) => {
          // the brand's own advertiser in the profile (saved with the profile; filled in when it's the only one)
          const advertiserId = await resolveAdvertiser(s);
          if (!advertiserId) return null;
          const found = await s.client.getTemplateTags(
            { region: s.region, accessToken: s.accessToken, brandId: s.brandId, profileId: s.profileId! },
            needed,
            [advertiserId],
          );
          return found.filter((t) => t.advertiserId === advertiserId);
        },
        { client },
      );
    } catch (err) {
      if (err instanceof AmazonError && err.kind === 'not-connected') {
        return answer('waiting-for-amazon', `Links are made once ${row.brandName} connects Amazon Ads.`, missing);
      }
      if (err instanceof AmazonError) {
        console.warn(`[amazon] links for brand ${row.brandId} failed: ${err.logLine()}`);
        return answer('amazon-error', AMAZON_LINK_FAILED, missing);
      }
      throw err;
    }
    if (!tags) {
      return answer(
        'waiting-for-amazon',
        `Links are made once ${row.brandName} chooses which advertiser in its Amazon Ads profile runs the brand.`,
        missing,
      );
    }
    for (const t of tags) templates.set(cacheKey(t.publisherId), t);
  }

  const rows: (typeof trackingLinks.$inferInsert)[] = [];
  /* placements whose publisher Amazon gave no template for: the others still get their links */
  const lacking: Placement[] = [];
  for (const p of ready) {
    const template = templates.get(cacheKey(publisherOf(p)!));
    if (!template) {
      console.warn(`[amazon] links for brand ${row.brandId}: no template tag for publisher ${publisherOf(p)}`);
      lacking.push(p);
      continue;
    }
    let url: string;
    try {
      url = buildCreatorLink({
        productUrl: row.productUrl,
        templateTag: template.tag,
        aaCampaignId: row.aaCampaignId,
        aaAdgroupId: row.aaAdgroupId,
        aaCreativeId: PLACEMENT_CODE[p],
      });
    } catch (err) {
      if (err instanceof TagError) return answer('invalid', err.message, missing);
      throw err;
    }
    rows.push({
      brandId: row.brandId,
      campaignId,
      creatorId,
      placement: p,
      url,
      aaCampaignId: row.aaCampaignId,
      aaAdgroupId: row.aaAdgroupId,
      aaCreativeId: PLACEMENT_CODE[p],
      publisherId: template.publisherId,
      source: 'api',
    });
  }

  const write = async (tx: Tx) => {
    const made = await tx
      .insert(trackingLinks)
      .values(rows)
      // any unique conflict (the tag, or a live link that appeared in the slot meanwhile) means it's already there
      .onConflictDoNothing()
      .returning({ id: trackingLinks.id, placement: trackingLinks.placement, publisherId: trackingLinks.publisherId });
    for (const m of made) {
      await audit(tx, opts.actor ?? null, {
        action: 'tracking_link.create',
        entityType: 'tracking_link',
        entityId: m.id,
        brandId: row.brandId,
        after: {
          campaignId,
          creatorId,
          placement: m.placement,
          aaCampaignId: row.aaCampaignId,
          aaAdgroupId: row.aaAdgroupId,
          aaCreativeId: PLACEMENT_CODE[m.placement],
          publisherId: m.publisherId,
        },
      });
    }
    return made.length;
  };
  const created = !rows.length ? 0 : isTransaction(q) ? await write(q as Tx) : await db().transaction(write);
  if (lacking.length) return answer('amazon-error', AMAZON_LINK_FAILED, [...lacking, ...noPublisher], created);

  if (noPublisher.length) {
    return answer(
      'waiting-for-publisher',
      'Some placements wait for an AIC admin to choose their Amazon publisher in Settings.',
      noPublisher,
      created,
    );
  }
  return answer('ready', created ? 'The creator’s links are ready.' : 'Every placement has its link.', [], created);
}

/** make every waiting link for a brand's active enrolments (after the brand connects, and once a day) */
export async function ensureBrandLinks(
  brandId: string,
  opts: Omit<EnsureLinksOptions, 'templates'> = {},
): Promise<{ checked: number; created: number; waiting: number; problems: number }> {
  const enrolments = await db()
    .select({ campaignId: campaignCreators.campaignId, creatorId: campaignCreators.creatorId })
    .from(campaignCreators)
    .innerJoin(campaigns, eq(campaigns.id, campaignCreators.campaignId))
    .where(
      and(
        eq(campaigns.brandId, brandId),
        eq(campaignCreators.status, 'active'),
        inArray(campaigns.status, ['draft', 'active']),
      ),
    );
  const templates = new Map<string, TemplateTag>();
  const out = { checked: 0, created: 0, waiting: 0, problems: 0 };
  for (const e of enrolments) {
    const r = await ensureLinks(db(), e.campaignId, e.creatorId, { ...opts, templates });
    out.checked++;
    out.created += r.created;
    if (r.waiting.length) out.waiting++;
    if (r.status === 'amazon-error' || r.status === 'invalid') out.problems++;
    // the brand's connection is the same for every enrolment: stop once Amazon can't be reached for it at all
    if (r.status === 'waiting-for-amazon' || (r.status === 'amazon-error' && !templates.size)) break;
  }
  return out;
}

/** queue ensureLinks for later, inside the caller's transaction (when the caller prefers not to wait at all) */
export async function queueEnsureLinks(tx: Tx, campaignId: string, creatorId: string): Promise<void> {
  await enqueue('amazon.links', { campaignId, creatorId }, { tx, maxAttempts: 4 });
}

/** Amazon's publisher list (the same for every advertiser), for the admin's publisher-per-placement setting. Uses
    any brand that is connected; empty when none is. */
export async function listPublishers(opts: { client?: AmazonClient } = {}): Promise<AmazonPublisher[]> {
  const client = opts.client ?? amazonClient();
  if (client.mode === 'mock') return MOCK_PUBLISHERS.map((p) => ({ ...p }));
  const [conn] = await db()
    .select({ brandId: amazonConnections.brandId })
    .from(amazonConnections)
    .where(
      and(inArray(amazonConnections.status, ['connected', 'failed']), sql`${amazonConnections.profileId} is not null`),
    )
    .limit(1);
  if (!conn) return [];
  return withSession(
    conn.brandId,
    (s) =>
      s.client.listPublishers({
        region: s.region,
        accessToken: s.accessToken,
        brandId: s.brandId,
        profileId: s.profileId!,
      }),
    { client },
  );
}
