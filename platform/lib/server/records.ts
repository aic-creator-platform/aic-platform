/* AIC Creator Platform: brands and campaigns. Admin-only writes, each in one transaction with its audit row.
   A new brand comes with an invite for its first brand user (they set a password, then connect Amazon Ads).
   A campaign gets its Amazon aa_campaignid here, unique for the brand, so every creator link made later carries it. */
import 'server-only';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { brands, campaigns, users, accessRequests, trackingLinks } from '@/db/schema';
import { slugify } from './applications';
import { audit } from './audit';
import { emitEvent } from './webhooks';
import { newToken } from './crypto';
import { db } from './db';
import { inviteEmail } from './email';
import { createInvite, INVITE_DAYS } from './invites';
import { queueEmail } from './notify';
import { findBrand } from './team';
import { ActionError, type Viewer } from './viewer';

const MARKETPLACES = [
  'amazon.com',
  'amazon.ca',
  'amazon.com.mx',
  'amazon.co.uk',
  'amazon.de',
  'amazon.fr',
  'amazon.it',
  'amazon.es',
  'amazon.nl',
];
const REGION: Record<string, 'na' | 'eu'> = {
  'amazon.com': 'na',
  'amazon.ca': 'na',
  'amazon.com.mx': 'na',
};

export function initialsOf(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : (parts[0]?.[1] ?? ''))
  ).toUpperCase();
}

export async function addBrand(
  actor: Viewer,
  v: { name: string; marketplace: string; userName?: string; userEmail: string; requestId?: string },
): Promise<{ url: string; name: string }> {
  const marketplace = v.marketplace.toLowerCase();
  if (!MARKETPLACES.includes(marketplace)) throw new ActionError('Choose a marketplace Amazon Attribution supports.');
  return db().transaction(async (tx) => {
    const taken = await tx.select({ id: users.id }).from(users).where(eq(users.email, v.userEmail)).limit(1);
    if (taken.length)
      throw new ActionError(
        'That email already has an account. Add the brand with another contact, then add them from its Team.',
        'conflict',
      );
    const [same] = await tx
      .select({ id: brands.id })
      .from(brands)
      .where(and(sql`lower(${brands.name}) = ${v.name.trim().toLowerCase()}`, isNull(brands.archivedAt)))
      .limit(1);
    if (same) throw new ActionError('There’s already a brand called ' + v.name + '.', 'conflict');
    let slug = slugify(v.name);
    const clash = (await tx.execute(
      sql`select slug from brands where slug = ${slug} or slug like ${slug + '-%'}`,
    )) as unknown as {
      slug: string;
    }[];
    if (clash.some((c) => c.slug === slug)) slug = slug + '-' + (clash.length + 1);
    const [b] = await tx
      .insert(brands)
      .values({ slug, name: v.name, initials: initialsOf(v.name), marketplace, region: REGION[marketplace] ?? 'eu' })
      .returning({ id: brands.id });
    const inv = await createInvite(tx, {
      kind: 'brand-user',
      email: v.userEmail,
      name: v.userName ?? null,
      brandId: b.id,
      createdBy: actor.userId,
    });
    await audit(tx, actor, {
      action: 'brand.create',
      entityType: 'brand',
      entityId: b.id,
      brandId: b.id,
      after: { name: v.name, marketplace, invited: v.userEmail },
    });
    await emitEvent(tx, 'brand.created', { brandId: b.id, slug, name: v.name, marketplace });
    await queueEmail(
      tx,
      inviteEmail(v.userEmail, { who: actor.name, what: v.name + ' on AIC', url: inv.url, days: INVITE_DAYS }),
    );
    // the access request this brand came from is done
    if (v.requestId)
      await tx
        .update(accessRequests)
        .set({ status: 'approved', handledBy: actor.userId, handledAt: new Date() })
        .where(eq(accessRequests.id, v.requestId));
    // the admin can send the same link themselves (the email only reaches addresses the mail service accepts)
    return { url: inv.url, name: v.userName || v.userEmail };
  });
}

/** an ASIN, or the ASIN inside an Amazon product link; anything else is refused */
export function parseProduct(input: string): string {
  const t = input.trim();
  if (/^[A-Z0-9]{10}$/i.test(t)) return t.toUpperCase();
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    throw new ActionError('Paste the product page link or its 10-character ASIN.');
  }
  if (u.protocol !== 'https:' || !/(^|\.)amazon\.(com|ca|com\.mx|co\.uk|de|fr|it|es|nl)$/.test(u.hostname))
    throw new ActionError('Use a link to the product on Amazon.');
  const m = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:[/?]|$)/i.exec(u.pathname + '/');
  if (!m) throw new ActionError('That link doesn’t name a product. Paste the product page link or its ASIN.');
  return m[1].toUpperCase();
}

/** a brand's campaigns are told apart by name on its screens, so no two open ones share it */
async function refuseSameName(tx: Tx, brandId: string, name: string, except?: string) {
  const [same] = await tx
    .select({ id: campaigns.id })
    .from(campaigns)
    .where(
      and(
        eq(campaigns.brandId, brandId),
        sql`lower(${campaigns.name}) = ${name.trim().toLowerCase()}`,
        ne(campaigns.status, 'archived'),
        except ? ne(campaigns.id, except) : undefined,
      ),
    )
    .limit(1);
  if (same) throw new ActionError('This brand already has a campaign called ' + name.trim() + '.', 'conflict');
}

export async function createCampaign(
  actor: Viewer,
  v: { brand: string; name: string; product: string; startsOn: string; endsOn?: string },
): Promise<void> {
  const brand = await findBrand(v.brand);
  if (!brand) throw new ActionError('Choose the brand this campaign is for.');
  const asin = parseProduct(v.product);
  if (v.endsOn && v.endsOn < v.startsOn) throw new ActionError('The end date is before the start date.');
  await db().transaction(async (tx) => {
    const [b] = await tx
      .select({ marketplace: brands.marketplace })
      .from(brands)
      .where(eq(brands.id, brand.id))
      .limit(1);
    await refuseSameName(tx, brand.id, v.name);
    let slug = slugify(v.name);
    const clash = await tx
      .select({ slug: campaigns.slug })
      .from(campaigns)
      .where(
        and(eq(campaigns.brandId, brand.id), sql`${campaigns.slug} = ${slug} or ${campaigns.slug} like ${slug + '-%'}`),
      );
    if (clash.some((c) => c.slug === slug)) slug = slug + '-' + (clash.length + 1);
    // Amazon's aa_campaignid: letters and digits only, unique for the advertiser
    const aaCampaignId =
      'aic' +
      newToken(9)
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 10)
        .toLowerCase();
    const [c] = await tx
      .insert(campaigns)
      .values({
        brandId: brand.id,
        slug,
        name: v.name,
        productName: asin,
        productAsin: asin,
        productUrl: 'https://www.' + b.marketplace + '/dp/' + asin,
        startsOn: v.startsOn,
        endsOn: v.endsOn ?? null,
        status: 'active',
        // no rates of its own: the campaign follows the brand's commission rules until someone sets some
        aaCampaignId,
        createdBy: actor.userId,
      })
      .returning({ id: campaigns.id });
    await audit(tx, actor, {
      action: 'campaign.create',
      entityType: 'campaign',
      entityId: c.id,
      brandId: brand.id,
      after: { name: v.name, asin, startsOn: v.startsOn, endsOn: v.endsOn ?? null },
    });
  });
}

/** Renames a brand (its name and the two-letter tile); its address (slug) stays, so links keep working. */
export async function updateBrand(
  actor: Viewer,
  brandId: string,
  v: { name: string; initials: string },
): Promise<void> {
  if (actor.role !== 'admin') throw new ActionError('Only the AIC team can edit brands.', 'forbidden');
  const name = v.name.trim().slice(0, 120);
  if (!name) throw new ActionError('Enter the brand’s name.');
  const initials = (v.initials.trim() || name)
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 2)
    .toUpperCase();
  await db().transaction(async (tx) => {
    const [b] = await tx.select().from(brands).where(eq(brands.id, brandId)).limit(1);
    if (!b) throw new ActionError('That brand no longer exists.', 'not-found');
    if (b.name === name && b.initials === initials) return;
    await tx.update(brands).set({ name, initials, updatedAt: new Date() }).where(eq(brands.id, brandId));
    await audit(tx, actor, {
      action: 'brand.update',
      entityType: 'brand',
      entityId: brandId,
      brandId,
      before: { name: b.name, initials: b.initials },
      after: { name, initials },
    });
  });
}

/** Archives a brand (or restores it). An archived brand leaves the lists, its Amazon sync and report emails stop,
    and no new links are made; its figures, statements and links are kept. Restoring brings it all back. */
export async function setBrandArchived(actor: Viewer, brandId: string, archived: boolean): Promise<void> {
  if (actor.role !== 'admin') throw new ActionError('Only the AIC team can archive brands.', 'forbidden');
  await db().transaction(async (tx) => {
    const [b] = await tx.select().from(brands).where(eq(brands.id, brandId)).limit(1);
    if (!b) throw new ActionError('That brand no longer exists.', 'not-found');
    if (!!b.archivedAt === archived) return;
    await tx
      .update(brands)
      .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
      .where(eq(brands.id, brandId));
    await audit(tx, actor, {
      action: archived ? 'brand.archive' : 'brand.restore',
      entityType: 'brand',
      entityId: brandId,
      brandId,
      after: { name: b.name },
    });
    if (archived) await emitEvent(tx, 'brand.archived', { brandId, slug: b.slug, name: b.name });
  });
}

/** the hosts Amazon serves product images from: a campaign's photo is a link to one of them */
const IMAGE_HOSTS =
  /^(m\.media-amazon\.com|images-na\.ssl-images-amazon\.com|images-eu\.ssl-images-amazon\.com|images-fe\.ssl-images-amazon\.com|ecx\.images-amazon\.com)$/;

/** a product image link from Amazon's image site, or '' for none; anything else is refused */
export function parseImageLink(input: string): string {
  const t = input.trim();
  if (!t) return '';
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    throw new ActionError('Paste the link to the product image on Amazon, or leave it empty.');
  }
  if (u.protocol !== 'https:' || !IMAGE_HOSTS.test(u.hostname) || !/\.(jpe?g|png|webp|gif)$/i.test(u.pathname))
    throw new ActionError(
      'Use the product image’s own link from Amazon (it starts with https://m.media-amazon.com/images/).',
    );
  return u.toString().slice(0, 500);
}

const lines = (list: string[]) =>
  list
    .map((x) => x.trim().replace(/^[-*•]\s*/, ''))
    .filter(Boolean)
    .slice(0, 20)
    .map((x) => x.slice(0, 300));

export interface CampaignEdit {
  name: string;
  productName: string;
  productLine: string;
  /** the product page link or ASIN; a different product is refused once the campaign has links */
  product: string;
  /** a product image link from Amazon, or '' */
  image: string;
  startsOn: string;
  endsOn: string | null;
  brief: string;
  dos: string[];
  donts: string[];
  deliverables: string[];
}

/** Edits a campaign: its name, product details and photo, dates, and the brief creators see (brief, do's, don'ts,
    what to post). Its slug and Amazon id stay, so links keep working. The product itself can change only before any
    link is made: links already shared point at it. One audit row lists what changed. */
export async function updateCampaign(actor: Viewer, campaignId: string, v: CampaignEdit): Promise<void> {
  if (actor.role !== 'admin') throw new ActionError('Only the AIC team can edit campaigns.', 'forbidden');
  if (!v.name.trim()) throw new ActionError('Give the campaign a name.');
  if (v.endsOn && v.endsOn < v.startsOn) throw new ActionError('The end date is before the start date.');
  const image = parseImageLink(v.image);
  await db().transaction(async (tx) => {
    const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1).for('update');
    if (!c) throw new ActionError('That campaign no longer exists.', 'not-found');
    const [b] = await tx.select({ marketplace: brands.marketplace }).from(brands).where(eq(brands.id, c.brandId));
    let asin = c.productAsin;
    let productUrl = c.productUrl;
    const asked = v.product.trim();
    if (asked && parseProduct(asked) !== c.productAsin) {
      const [link] = await tx
        .select({ id: trackingLinks.id })
        .from(trackingLinks)
        .where(eq(trackingLinks.campaignId, c.id))
        .limit(1);
      if (link)
        throw new ActionError(
          'Creators already have links to this product. To promote a different product, create a new campaign.',
        );
      asin = parseProduct(asked);
      productUrl = 'https://www.' + b.marketplace + '/dp/' + asin;
    }
    const next = {
      name: v.name.trim().slice(0, 120),
      productName: (v.productName.trim() || asin || c.productName).slice(0, 200),
      productLine: v.productLine.trim().slice(0, 200) || null,
      productAsin: asin,
      productUrl,
      productImageKey: image || null,
      startsOn: v.startsOn,
      endsOn: v.endsOn,
      brief: v.brief.trim().slice(0, 4000),
      dos: lines(v.dos),
      donts: lines(v.donts),
      deliverables: lines(v.deliverables),
    };
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
      (k) => JSON.stringify(next[k] ?? null) !== JSON.stringify(c[k] ?? null),
    );
    if (!changed.length) return;
    await tx
      .update(campaigns)
      .set({ ...next, updatedAt: new Date() })
      .where(eq(campaigns.id, c.id));
    await audit(tx, actor, {
      action: 'campaign.update',
      entityType: 'campaign',
      entityId: c.id,
      brandId: c.brandId,
      before: Object.fromEntries(changed.map((k) => [k, c[k] ?? null])),
      after: { name: next.name, changed },
    });
  });
}

/** Ends a campaign today, archives it (hidden from lists, no new links), or reopens it (live again, no end date). */
export async function setCampaignState(
  actor: Viewer,
  campaignId: string,
  state: 'end' | 'archive' | 'reopen',
  today = new Date().toISOString().slice(0, 10),
): Promise<void> {
  if (actor.role !== 'admin') throw new ActionError('Only the AIC team can change a campaign.', 'forbidden');
  await db().transaction(async (tx) => {
    const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1).for('update');
    if (!c) throw new ActionError('That campaign no longer exists.', 'not-found');
    const set =
      state === 'end'
        ? { endsOn: c.endsOn && c.endsOn < today ? c.endsOn : today < c.startsOn ? c.startsOn : today }
        : state === 'archive'
          ? { status: 'archived' as const }
          : { status: 'active' as const, endsOn: c.endsOn && c.endsOn <= today ? null : c.endsOn };
    await tx
      .update(campaigns)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(campaigns.id, c.id));
    await audit(tx, actor, {
      action: 'campaign.' + state,
      entityType: 'campaign',
      entityId: c.id,
      brandId: c.brandId,
      before: { status: c.status, endsOn: c.endsOn },
      after: { name: c.name, ...set },
    });
  });
}

/** an access request handled without adding a brand: contacted, or declined */
export async function setAccessRequest(actor: Viewer, id: string, status: 'contacted' | 'declined'): Promise<void> {
  await db().transaction(async (tx) => {
    const done = await tx
      .update(accessRequests)
      .set({ status, handledBy: actor.userId, handledAt: new Date() })
      .where(eq(accessRequests.id, id))
      .returning({ id: accessRequests.id });
    if (!done.length) throw new ActionError('That request no longer exists.', 'not-found');
    await audit(tx, actor, { action: 'access_request.' + status, entityType: 'access_request', entityId: id });
  });
}
