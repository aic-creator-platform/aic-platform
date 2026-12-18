/* AIC Creator Platform: brands, campaigns, creators, tracking links and the daily Amazon figures.
   Money is in integer cents and commission rates in basis points (12.5% = 1250), never floating point. */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  pgView,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const created = () => ts('created_at').notNull().defaultNow();
const updated = () => ts('updated_at').notNull().defaultNow();

/** Where a tracking link is used. A creator chooses ManyChat, link-in-bio and the Facebook bio button
    (CHOSEN_PLACEMENTS); 'manychat-growth', the link for ManyChat growth tools, comes with ManyChat. Each has its own
    Amazon tag and commission rate. */
export const placementEnum = pgEnum('placement', ['manychat', 'manychat-growth', 'link-in-bio', 'facebook-bio-button']);
export const PLACEMENTS = placementEnum.enumValues;

/** the highest commission rate, in basis points (150%) */
export const MAX_RATE_BPS = 15000;

/** commission rates for the four placements, in basis points (0 to MAX_RATE_BPS) */
export const rateColumns = () => ({
  rateManychatBps: integer('rate_manychat_bps').notNull().default(0),
  rateLinkInBioBps: integer('rate_link_in_bio_bps').notNull().default(0),
  rateFbBioBps: integer('rate_fb_bio_bps').notNull().default(0),
  rateManychatGrowthBps: integer('rate_manychat_growth_bps').notNull().default(0),
});
/** the range check on the four rate columns (a null rate, as on a campaign following its brand, passes) */
export const ratesInRangeSql = sql.raw(
  ['rate_manychat_bps', 'rate_link_in_bio_bps', 'rate_fb_bio_bps', 'rate_manychat_growth_bps']
    .map((c) => `${c} between 0 and ${MAX_RATE_BPS}`)
    .join(' and '),
);
const ratesInRange = (table: string) => check(table + '_rates_range', ratesInRangeSql);

/* ==== Brands ==== */

export const accountTypeEnum = pgEnum('amazon_account_type', ['seller', 'vendor']);
export const regionEnum = pgEnum('amazon_region', ['na', 'eu', 'fe']);

export const brands = pgTable('brands', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** the URL id: /admin/brands/haverly-skin */
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  initials: text('initials').notNull(),
  accountType: accountTypeEnum('account_type'),
  marketplace: text('marketplace').notNull().default('amazon.com'),
  region: regionEnum('region').notNull().default('na'),
  /** the brand's report emails (Reports): both on until the brand switches one off */
  weeklyReport: boolean('weekly_report').notNull().default(true),
  monthlyReport: boolean('monthly_report').notNull().default(true),
  createdAt: created(),
  updatedAt: updated(),
  archivedAt: ts('archived_at'),
});

export const brandMemberRoleEnum = pgEnum('brand_member_role', ['owner', 'member']);

/** which brand users belong to which brand (a brand user only ever sees the brands listed here) */
export const brandMembers = pgTable(
  'brand_members',
  {
    brandId: uuid('brand_id')
      .notNull()
      .references(() => brands.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: brandMemberRoleEnum('role').notNull().default('member'),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.userId] }), index('brand_members_user_idx').on(t.userId)],
);

export const amazonStatusEnum = pgEnum('amazon_status', ['connected', 'expired', 'failed', 'disconnected']);

/** A brand's Amazon Ads connection. The refresh token is encrypted (lib/server/crypto.ts); the short-lived access
    token is cached encrypted too, with its expiry. */
export const amazonConnections = pgTable(
  'amazon_connections',
  {
    brandId: uuid('brand_id')
      .primaryKey()
      .references(() => brands.id, { onDelete: 'cascade' }),
    status: amazonStatusEnum('status').notNull(),
    profileId: text('profile_id'),
    profileName: text('profile_name'),
    /** the advertiser inside the profile that runs the brand (a vendor profile can hold several) */
    advertiserId: text('advertiser_id'),
    countryCode: text('country_code'),
    currencyCode: text('currency_code'),
    timezone: text('timezone'),
    refreshTokenEnc: text('refresh_token_enc'),
    accessTokenEnc: text('access_token_enc'),
    accessTokenExpiresAt: ts('access_token_expires_at'),
    connectedBy: uuid('connected_by').references(() => users.id, { onDelete: 'set null' }),
    connectedAt: ts('connected_at'),
    lastSyncAt: ts('last_sync_at'),
    lastGoodSyncAt: ts('last_good_sync_at'),
    lastError: text('last_error'),
    updatedAt: updated(),
  },
  (t) => [
    // one AIC brand per Amazon advertiser at a time, or two brands would sync each other's figures
    uniqueIndex('amazon_connections_advertiser_uq')
      .on(t.profileId, t.advertiserId)
      .where(sql`status in ('connected', 'failed') and profile_id is not null`),
  ],
);

/* ==== Campaigns ==== */

export const campaignStatusEnum = pgEnum('campaign_status', ['draft', 'active', 'archived']);

export const campaigns = pgTable(
  'campaigns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => brands.id, { onDelete: 'restrict' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    productName: text('product_name').notNull(),
    productAsin: text('product_asin'),
    /** the Amazon product or Store page every link in the campaign lands on */
    productUrl: text('product_url'),
    productLine: text('product_line'),
    productImageKey: text('product_image_key'),
    brief: text('brief').notNull().default(''),
    dos: text('dos')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    donts: text('donts')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    deliverables: text('deliverables')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on'),
    status: campaignStatusEnum('status').notNull().default('draft'),
    /** the campaign's own rates, or all four null: the campaign follows the brand's commission rules */
    rateManychatBps: integer('rate_manychat_bps'),
    rateLinkInBioBps: integer('rate_link_in_bio_bps'),
    rateFbBioBps: integer('rate_fb_bio_bps'),
    rateManychatGrowthBps: integer('rate_manychat_growth_bps'),
    retainerCents: integer('retainer_cents').notNull().default(0),
    /** Amazon's aa_campaignid for this campaign; Amazon requires it unique per advertiser and marketplace */
    aaCampaignId: text('aa_campaign_id').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    unique('campaigns_brand_slug_uq').on(t.brandId, t.slug),
    unique('campaigns_brand_aa_uq').on(t.brandId, t.aaCampaignId),
    index('campaigns_brand_idx').on(t.brandId),
    ratesInRange('campaigns'),
    check(
      'campaigns_rates_all_or_none',
      sql`(rate_manychat_bps is null) = (rate_link_in_bio_bps is null) and (rate_link_in_bio_bps is null) = (rate_fb_bio_bps is null) and (rate_fb_bio_bps is null) = (rate_manychat_growth_bps is null)`,
    ),
    check('campaigns_dates', sql`ends_on is null or ends_on >= starts_on`),
    check('campaigns_retainer', sql`retainer_cents >= 0`),
  ],
);

export const campaignAssets = pgTable('campaign_assets', {
  id: uuid('id').primaryKey().defaultRandom(),
  campaignId: uuid('campaign_id')
    .notNull()
    .references(() => campaigns.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  storageKey: text('storage_key').notNull(),
  createdAt: created(),
});

/* ==== Creators ==== */

export const creatorStatusEnum = pgEnum('creator_status', ['applied', 'invited', 'active', 'inactive']);
export const payoutMethodEnum = pgEnum('payout_method', ['paypal', 'bank', 'wise']);

export const creators = pgTable(
  'creators',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** null until the creator has an account (an approved applicant before they set a password) */
    userId: uuid('user_id')
      .unique()
      .references(() => users.id, { onDelete: 'set null' }),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    handle: text('handle'),
    photoKey: text('photo_key'),
    status: creatorStatusEnum('status').notNull(),
    payoutMethod: payoutMethodEnum('payout_method'),
    payoutEmail: text('payout_email'),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index('creators_status_idx').on(t.status)],
);

/** the placements a creator uses (chosen at onboarding: never 'manychat-growth', which comes with 'manychat') */
export const creatorPlacements = pgTable(
  'creator_placements',
  {
    creatorId: uuid('creator_id')
      .notNull()
      .references(() => creators.id, { onDelete: 'cascade' }),
    placement: placementEnum('placement').notNull(),
  },
  (t) => [primaryKey({ columns: [t.creatorId, t.placement] })],
);

export const enrollmentStatusEnum = pgEnum('enrollment_status', ['invited', 'active', 'declined', 'removed']);

/** a creator on a campaign */
export const campaignCreators = pgTable(
  'campaign_creators',
  {
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    creatorId: uuid('creator_id')
      .notNull()
      .references(() => creators.id, { onDelete: 'cascade' }),
    status: enrollmentStatusEnum('status').notNull(),
    /** Amazon's aa_adgroupid for this creator in this campaign */
    aaAdgroupId: text('aa_adgroup_id').notNull(),
    invitedAt: ts('invited_at'),
    joinedAt: ts('joined_at'),
    inviteLinkId: uuid('invite_link_id'),
    createdAt: created(),
  },
  (t) => [
    primaryKey({ columns: [t.campaignId, t.creatorId] }),
    unique('campaign_creators_adgroup_uq').on(t.campaignId, t.aaAdgroupId),
    index('campaign_creators_creator_idx').on(t.creatorId),
  ],
);

/* ==== Tracking links and the daily figures ==== */

export const linkSourceEnum = pgEnum('link_source', ['api', 'imported']);

/** One creator's link for one placement in one campaign. The URL is the campaign's product page with Amazon's
    attribution parameters (aa_campaignid, aa_adgroupid, aa_creativeid) filled in from Amazon's template. */
export const trackingLinks = pgTable(
  'tracking_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => brands.id, { onDelete: 'restrict' }),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    creatorId: uuid('creator_id')
      .notNull()
      .references(() => creators.id, { onDelete: 'restrict' }),
    placement: placementEnum('placement').notNull(),
    url: text('url').notNull(),
    aaCampaignId: text('aa_campaign_id').notNull(),
    aaAdgroupId: text('aa_adgroup_id').notNull(),
    aaCreativeId: text('aa_creative_id').notNull(),
    publisherId: text('publisher_id'),
    source: linkSourceEnum('source').notNull().default('api'),
    createdAt: created(),
    endedAt: ts('ended_at'),
  },
  (t) => [
    unique('tracking_links_tag_uq').on(t.brandId, t.aaCampaignId, t.aaAdgroupId, t.aaCreativeId),
    index('tracking_links_campaign_idx').on(t.campaignId),
    index('tracking_links_creator_idx').on(t.creatorId),
    index('tracking_links_brand_source_idx').on(t.brandId, t.source),
    // one live link per creator, placement and campaign (an import can't add a second one)
    uniqueIndex('tracking_links_slot_uq')
      .on(t.campaignId, t.creatorId, t.placement)
      .where(sql`ended_at is null`),
  ],
);

/** One day of one link, as Amazon last reported it. Amazon revises figures for 28 days, so the sync rewrites the
    last 30 days every day. "Total" columns include brand halo sales (other products from the brand). */
export const linkDailyMetrics = pgTable(
  'link_daily_metrics',
  {
    linkId: uuid('link_id')
      .notNull()
      .references(() => trackingLinks.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    clicks: integer('clicks').notNull().default(0),
    detailPageViews: integer('detail_page_views').notNull().default(0),
    addToCarts: integer('add_to_carts').notNull().default(0),
    purchases: integer('purchases').notNull().default(0),
    unitsSold: integer('units_sold').notNull().default(0),
    salesCents: bigint('sales_cents', { mode: 'number' }).notNull().default(0),
    totalDetailPageViews: integer('total_detail_page_views').notNull().default(0),
    totalAddToCarts: integer('total_add_to_carts').notNull().default(0),
    totalPurchases: integer('total_purchases').notNull().default(0),
    totalUnitsSold: integer('total_units_sold').notNull().default(0),
    totalSalesCents: bigint('total_sales_cents', { mode: 'number' }).notNull().default(0),
    /** Amazon masks a tag with fewer than 10 lifetime clicks: its figures read zero until it passes 10 */
    masked: boolean('masked').notNull().default(false),
    syncedAt: ts('synced_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.linkId, t.day] }), index('link_daily_metrics_day_idx').on(t.day)],
);

/** Report rows whose tags don't match a link here (tags made outside AIC): the "unattributed" row. */
export const unmatchedDailyMetrics = pgTable(
  'unmatched_daily_metrics',
  {
    brandId: uuid('brand_id')
      .notNull()
      .references(() => brands.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    tagKey: text('tag_key').notNull(),
    /** 'api' rows are rewritten by each sync; 'imported' rows (the CSV fallback) are left alone by it */
    source: linkSourceEnum('source').notNull().default('api'),
    clicks: integer('clicks').notNull().default(0),
    purchases: integer('purchases').notNull().default(0),
    salesCents: bigint('sales_cents', { mode: 'number' }).notNull().default(0),
    syncedAt: ts('synced_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.day, t.tagKey, t.source] })],
);

/** What Amazon reports for an AIC campaign or creator but not for any one of its links. Amazon hides every figure
    of a link under 10 lifetime clicks, yet still counts those clicks (and anything they led to) in the campaign's
    and the creator's (ad group's) totals. Each sync rewrites its window: per day, the creator's ad-group total less
    their links' figures (creator_id set), then the campaign's total less its links' and those creator rows
    (creator_id null). Links plus these rows add up to Amazon's campaign total. */
export const unsplitDailyMetrics = pgTable(
  'unsplit_daily_metrics',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => brands.id, { onDelete: 'cascade' }),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    /** null: Amazon reports it only for the campaign as a whole */
    creatorId: uuid('creator_id').references(() => creators.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    clicks: integer('clicks').notNull().default(0),
    detailPageViews: integer('detail_page_views').notNull().default(0),
    addToCarts: integer('add_to_carts').notNull().default(0),
    purchases: integer('purchases').notNull().default(0),
    unitsSold: integer('units_sold').notNull().default(0),
    salesCents: bigint('sales_cents', { mode: 'number' }).notNull().default(0),
    totalDetailPageViews: integer('total_detail_page_views').notNull().default(0),
    totalAddToCarts: integer('total_add_to_carts').notNull().default(0),
    totalPurchases: integer('total_purchases').notNull().default(0),
    totalUnitsSold: integer('total_units_sold').notNull().default(0),
    totalSalesCents: bigint('total_sales_cents', { mode: 'number' }).notNull().default(0),
    syncedAt: ts('synced_at').notNull().defaultNow(),
  },
  (t) => [
    index('unsplit_daily_metrics_brand_day_idx').on(t.brandId, t.day),
    index('unsplit_daily_metrics_creator_idx').on(t.creatorId, t.day),
  ],
);

/** Every Amazon figure by brand, campaign, creator and day: the links' rows (placement and link_id set) and the
    unsplit rows (placement and link_id null; creator_id null for a campaign-only row). Totals by brand, campaign,
    creator or day read this so they match Amazon's own; anything per link or placement reads link_daily_metrics. */
export const allDailyMetrics = pgView('all_daily_metrics', {
  brandId: uuid('brand_id').notNull(),
  campaignId: uuid('campaign_id').notNull(),
  creatorId: uuid('creator_id'),
  placement: placementEnum('placement'),
  linkId: uuid('link_id'),
  day: date('day').notNull(),
  clicks: integer('clicks').notNull(),
  detailPageViews: integer('detail_page_views').notNull(),
  addToCarts: integer('add_to_carts').notNull(),
  purchases: integer('purchases').notNull(),
  unitsSold: integer('units_sold').notNull(),
  salesCents: bigint('sales_cents', { mode: 'number' }).notNull(),
  totalDetailPageViews: integer('total_detail_page_views').notNull(),
  totalAddToCarts: integer('total_add_to_carts').notNull(),
  totalPurchases: integer('total_purchases').notNull(),
  totalUnitsSold: integer('total_units_sold').notNull(),
  totalSalesCents: bigint('total_sales_cents', { mode: 'number' }).notNull(),
}).as(sql`
  select l.brand_id, l.campaign_id, l.creator_id, l.placement, m.link_id, m.day, m.clicks, m.detail_page_views,
    m.add_to_carts, m.purchases, m.units_sold, m.sales_cents, m.total_detail_page_views, m.total_add_to_carts,
    m.total_purchases, m.total_units_sold, m.total_sales_cents
  from link_daily_metrics m join tracking_links l on l.id = m.link_id
  union all
  select u.brand_id, u.campaign_id, u.creator_id, null::placement, null::uuid, u.day, u.clicks, u.detail_page_views,
    u.add_to_carts, u.purchases, u.units_sold, u.sales_cents, u.total_detail_page_views, u.total_add_to_carts,
    u.total_purchases, u.total_units_sold, u.total_sales_cents
  from unsplit_daily_metrics u`);

/* ==== The front door: applications, access requests, invites ==== */

export const socialPlatformEnum = pgEnum('social_platform', ['instagram', 'facebook']);
export const applicationStatusEnum = pgEnum('application_status', ['new', 'under-review', 'approved', 'declined']);

export const applications = pgTable(
  'applications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    fullName: text('full_name').notNull(),
    email: text('email').notNull(),
    platform: socialPlatformEnum('platform').notNull(),
    handle: text('handle').notNull(),
    placements: placementEnum('placements').array().notNull(),
    status: applicationStatusEnum('status').notNull().default('new'),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: ts('reviewed_at'),
    creatorId: uuid('creator_id').references(() => creators.id, { onDelete: 'set null' }),
    createdAt: created(),
  },
  (t) => [index('applications_status_idx').on(t.status, t.createdAt)],
);

export const brandKindEnum = pgEnum('brand_kind', ['brand', 'agency']);
export const brandRegistryEnum = pgEnum('brand_registry', ['enrolled', 'vendor', 'not-yet', 'not-sure']);
export const requestStatusEnum = pgEnum('request_status', ['new', 'contacted', 'approved', 'declined']);

export const accessRequests = pgTable('access_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  workEmail: text('work_email').notNull(),
  companyName: text('company_name'),
  kind: brandKindEnum('kind').notNull(),
  brandRegistry: brandRegistryEnum('brand_registry').notNull(),
  status: requestStatusEnum('status').notNull().default('new'),
  handledBy: uuid('handled_by').references(() => users.id, { onDelete: 'set null' }),
  handledAt: ts('handled_at'),
  createdAt: created(),
});

export const inviteKindEnum = pgEnum('invite_kind', ['admin', 'brand-user', 'creator']);

/** A one-person invite: the email gets a link with a random token; only its SHA-256 hash is stored here. */
export const invites = pgTable(
  'invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: inviteKindEnum('kind').notNull(),
    email: text('email').notNull(),
    name: text('name'),
    brandId: uuid('brand_id').references(() => brands.id, { onDelete: 'cascade' }),
    creatorId: uuid('creator_id').references(() => creators.id, { onDelete: 'cascade' }),
    campaignId: uuid('campaign_id').references(() => campaigns.id, { onDelete: 'cascade' }),
    /** the inviter's note, shown on the invite page (campaign invites) */
    message: text('message'),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: ts('expires_at').notNull(),
    acceptedAt: ts('accepted_at'),
    revokedAt: ts('revoked_at'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: created(),
  },
  (t) => [index('invites_email_idx').on(t.email)],
);

/** A reusable campaign link creators join with, on set terms, until its cap, expiry or revocation. It is a
    share link, so the token is kept encrypted for showing again; lookups use the hash. */
export const inviteLinks = pgTable(
  'invite_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    tokenEnc: text('token_enc').notNull(),
    cap: integer('cap').notNull(),
    used: integer('used').notNull().default(0),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    template: text('template').notNull().default(''),
    ...rateColumns(),
    retainerCents: integer('retainer_cents').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: created(),
  },
  () => [ratesInRange('invite_links'), check('invite_links_cap', sql`cap > 0 and used >= 0 and used <= cap`)],
);

export const reportRecipients = pgTable(
  'report_recipients',
  {
    brandId: uuid('brand_id')
      .notNull()
      .references(() => brands.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.email] })],
);
