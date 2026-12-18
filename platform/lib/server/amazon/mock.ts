/* AIC Creator Platform: a stand-in Amazon for AMAZON_MODE=mock (the default until AIC's API access is approved).
   It answers every AmazonClient call the way Amazon does, from deterministic fixtures:

   - Consent: there is no Amazon page. The consent URL is our own callback with a mock code and the real state, so
     the state cookie, the session binding and the code exchange all run exactly as they will live.
   - Tokens: "mock-at-..." and "mock-rt-..." values, sealed and refreshed like real ones. A refresh token containing
     "revoked" is refused with invalid_grant, to exercise the reconnect path.
   - Profiles: one seller (or vendor) profile named after the brand in its region, plus a legacy AMAZON_ATTRIBUTION
     profile that the client filters out. Vendors get a second marketplace, so the "choose a profile" step shows.
   - Advertisers: a seller profile holds one advertiser; a vendor profile holds two (the brand and "<brand> Home"),
     so the "which advertiser" choice shows too. Template tags and the report honour the advertiser filter.
   - Publishers and the non-macro template tag, in Amazon's own response shapes.
   - The report: daily rows for the brand's API tracking links, from the day each link was made. Clicks follow the
     placement and the weekday; conversions on recent days are only partly reported (Amazon's 14-day window), and the
     latest day is partial. About one tag in six is "quiet": it never reaches 10 lifetime clicks, so Amazon masks it
     and its rows read zero. One tag made outside AIC (a brand newsletter) is reported too, as Amazon would. */
import 'server-only';
import { and, eq } from 'drizzle-orm';
import { brands, trackingLinks } from '@/db/schema';
import { newToken } from '../crypto';
import { db } from '../db';
import {
  AmazonAuthError,
  AmazonRequestError,
  AmazonRevokedError,
  addDays,
  amazonDay,
  eligibleProfiles,
  normalizeGroupEntry,
  normalizeReportEntry,
  REPORT_METRICS,
  templateTagsOf,
  type AmazonCall,
  type AmazonClient,
  type GroupRow,
  type Placement,
  type Region,
  type ReportRow,
} from './client';

/** FNV-1a: a small, stable hash for fixtures (not for anything secret) */
function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
const unit = (s: string) => fnv(s) / 4_294_967_296;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export const MOCK_PUBLISHERS = [
  { id: '9101', name: 'ManyChat', macroEnabled: false },
  { id: '9102', name: 'Linktree', macroEnabled: false },
  { id: '9103', name: 'Facebook', macroEnabled: true },
  { id: '9104', name: 'Instagram', macroEnabled: false },
  { id: '9199', name: 'Other', macroEnabled: false },
];
const MOCK_DEFAULT_PUBLISHER: Record<Placement, string> = {
  manychat: '9101',
  'link-in-bio': '9102',
  'facebook-bio-button': '9103',
  'manychat-growth': '9101',
};

const MARKETS: Record<Region, [country: string, currency: string, tz: string, marketplace: string][]> = {
  na: [
    ['US', 'USD', 'America/Los_Angeles', 'ATVPDKIKX0DER'],
    ['CA', 'CAD', 'America/Los_Angeles', 'A2EUQ1WTGCTBG2'],
  ],
  eu: [
    ['GB', 'GBP', 'Europe/London', 'A1F83G8C2ARO7P'],
    ['DE', 'EUR', 'Europe/Paris', 'A1PA6795UKMFR9'],
  ],
  fe: [
    ['JP', 'JPY', 'Asia/Tokyo', 'A1VC38T7YXB528'],
    ['AU', 'AUD', 'Australia/Sydney', 'A39IBJ37TRP1C6'],
  ],
};

/** a stable 13-digit profile id for a brand's nth mock profile */
export function mockProfileId(brandId: string, n = 0): string {
  return '3' + String(fnv('profile:' + brandId + ':' + n) % 1_000_000_000_000).padStart(12, '0');
}
/** the nth advertiser in a mock profile */
export function mockAdvertiserId(profileId: string, n = 0): string {
  return 'ENTITY' + (fnv('advertiser:' + profileId + ':' + n) % 100_000_000).toString(36).toUpperCase();
}

async function brandOf(brandId: string) {
  const [b] = await db()
    .select({ name: brands.name, accountType: brands.accountType, region: brands.region })
    .from(brands)
    .where(eq(brands.id, brandId))
    .limit(1);
  return b ?? null;
}

/** the advertisers in a mock profile: one for a seller brand, two for a vendor */
async function advertisersIn(call: AmazonCall & { profileId: string }) {
  const b = await brandOf(call.brandId);
  const name = b?.name ?? 'Brand';
  const list = [{ advertiserId: mockAdvertiserId(call.profileId, 0), name }];
  if (b?.accountType === 'vendor')
    list.push({ advertiserId: mockAdvertiserId(call.profileId, 1), name: name + ' Home' });
  return list;
}

/** the advertisers a call asks for: all of the profile's, or the ones named (an unknown one is refused, as Amazon
    does) */
async function pickAdvertisers(call: AmazonCall & { profileId: string }, ids: string[] | undefined, what: string) {
  const all = await advertisersIn(call);
  if (!ids?.length) return all;
  if (ids.some((id) => !all.some((a) => a.advertiserId === id))) {
    throw new AmazonRequestError(what, 400, 'invalid advertiser identifier');
  }
  return all.filter((a) => ids.includes(a.advertiserId));
}

/** tags that never reach 10 lifetime clicks (masked by Amazon) */
export function isQuietTag(tagKey: string): boolean {
  return fnv('quiet:' + tagKey) % 6 === 0;
}

/** what one tag really got on one day (before Amazon's masking) */
function clicksOn(tagKey: string, created: string, day: string, today: string, steady = false): number {
  const age = daysBetween(created, day);
  if (age < 0) return 0;
  // a quiet tag: a click on its first day, then now and then for a week, never 10 in all
  if (!steady && isQuietTag(tagKey)) return age < 7 && (age === 0 || unit('q:' + tagKey + day) < 0.5) ? 1 : 0;
  const creative = tagKey.split('/')[2] ?? '';
  const weight = creative.startsWith('mc')
    ? 1
    : creative.startsWith('lib')
      ? 0.75
      : creative.startsWith('fb')
        ? 0.45
        : 0.6;
  const base = 4 + (fnv('base:' + tagKey) % 26);
  const weekday = new Date(day + 'T00:00:00Z').getUTCDay();
  const week = weekday === 0 || weekday === 6 ? 1.2 : 1;
  const ramp = Math.min(1, 0.3 + age / 10);
  const noise = 0.75 + unit('n:' + tagKey + day) * 0.5;
  // the latest day is still coming in (clicks can take up to 24 hours to appear)
  const partial = day === today ? 0.6 : 1;
  return Math.round(base * weight * week * ramp * noise * partial);
}

function lifetimeClicks(tagKey: string, created: string, today: string, steady: boolean): number {
  let total = 0;
  const from = created > addDays(today, -400) ? created : addDays(today, -400);
  for (let d = from; d <= today; d = addDays(d, 1)) {
    total += clicksOn(tagKey, created, d, today, steady);
    if (total >= 10) break;
  }
  return total;
}

/** Amazon-shaped report entries for one tag across the range */
function entriesFor(
  tag: {
    campaignId: string;
    adGroupId: string;
    creativeId: string;
    created: string;
    publisher: string;
    steady?: boolean;
  },
  range: { startDate: string; endDate: string },
  /** false: the real figures, before Amazon's per-tag masking (what the campaign and ad group totals count) */
  mask = true,
): Record<string, unknown>[] {
  const key = `${tag.campaignId}/${tag.adGroupId}/${tag.creativeId}`;
  const today = range.endDate;
  const steady = tag.steady ?? false;
  const masked = mask && lifetimeClicks(key, tag.created, today, steady) < 10;
  const priceCents = 1800 + (fnv('price:' + tag.campaignId) % 3200);
  const out: Record<string, unknown>[] = [];
  for (let d = range.startDate; d <= range.endDate; d = addDays(d, 1)) {
    const clicks = clicksOn(key, tag.created, d, today, steady);
    if (!clicks) continue;
    const age = daysBetween(d, today);
    const reported = age >= 14 ? 1 : 0.35 + 0.65 * (age / 14);
    const u = (s: string) => unit(s + ':' + key + d);
    const purchases = Math.round(clicks * (0.045 + u('p') * 0.035) * reported);
    const dpv = Math.round(clicks * (0.55 + u('v') * 0.15));
    const atc = Math.round(clicks * (0.12 + u('a') * 0.06) * reported);
    const units = purchases + Math.round(purchases * u('u') * 0.25);
    const salesCents = units * priceCents;
    const zero = (n: number) => (masked ? 0 : n);
    out.push({
      date: amazonDay(d),
      campaignId: tag.campaignId,
      adGroupId: tag.adGroupId,
      creativeId: tag.creativeId,
      publisher: tag.publisher,
      'Click-throughs': zero(clicks),
      attributedDetailPageViewsClicks14d: zero(dpv),
      attributedAddToCartClicks14d: zero(atc),
      attributedPurchases14d: zero(purchases),
      unitsSold14d: zero(units),
      attributedSales14d: zero(salesCents) / 100,
      attributedTotalDetailPageViewsClicks14d: zero(Math.round(dpv * 1.3)),
      attributedTotalAddToCartClicks14d: zero(Math.round(atc * 1.25)),
      attributedTotalPurchases14d: zero(Math.round(purchases * 1.15)),
      totalUnitsSold14d: zero(Math.round(units * 1.15)),
      totalAttributedSales14d: zero(Math.round(salesCents * 1.18)) / 100,
    });
  }
  return out;
}

/** the tags the mock reports for a brand: its API links, plus one tag the brand made outside AIC (Amazon reports it,
    and no link here matches it). The brand's links are all tagged under the chosen advertiser; an unknown advertiser
    is refused. */
async function mockTags(
  call: AmazonCall & { profileId: string },
  range: { startDate: string; endDate: string },
  filter: { advertiserIds?: string[] } | undefined,
) {
  await pickAdvertisers(call, filter?.advertiserIds, 'the performance report');
  const links = await db()
    .select({
      aaCampaignId: trackingLinks.aaCampaignId,
      aaAdgroupId: trackingLinks.aaAdgroupId,
      aaCreativeId: trackingLinks.aaCreativeId,
      publisherId: trackingLinks.publisherId,
      createdAt: trackingLinks.createdAt,
    })
    .from(trackingLinks)
    .where(and(eq(trackingLinks.brandId, call.brandId), eq(trackingLinks.source, 'api')));
  const tags: Parameters<typeof entriesFor>[0][] = links.map((l) => ({
    campaignId: l.aaCampaignId,
    adGroupId: l.aaAdgroupId,
    creativeId: l.aaCreativeId,
    created: l.createdAt.toISOString().slice(0, 10),
    publisher: MOCK_PUBLISHERS.find((p) => p.id === l.publisherId)?.name ?? 'Other',
  }));
  tags.push({
    campaignId: 'aic-mock-outside',
    adGroupId: 'brand-newsletter',
    creativeId: 'email',
    created: addDays(range.endDate, -60),
    publisher: 'Other',
    steady: true,
  });
  return tags;
}

function requireToken(call: AmazonCall, what: string) {
  if (!call.accessToken.startsWith('mock-at-')) throw new AmazonAuthError(what, 401);
}

const mock: AmazonClient = {
  mode: 'mock',

  authorizeUrl(_region, state, redirectUri) {
    return `${redirectUri}?code=mock-${newToken(18)}&state=${encodeURIComponent(state)}`;
  },

  async exchangeCode(_region, code) {
    if (!/^mock-[A-Za-z0-9_-]{16,64}$/.test(code)) {
      throw new AmazonRequestError('the sign-in code', 400, 'the code expired or was already used');
    }
    return { accessToken: 'mock-at-' + newToken(24), refreshToken: 'mock-rt-' + newToken(24), expiresIn: 3600 };
  },

  async refreshAccessToken(_region, refreshToken) {
    if (!refreshToken.startsWith('mock-rt-') || refreshToken.includes('revoked')) throw new AmazonRevokedError();
    return { accessToken: 'mock-at-' + newToken(24), refreshToken: null, expiresIn: 3600 };
  },

  async listProfiles(call) {
    requireToken(call, 'the advertiser profiles');
    const b = await brandOf(call.brandId);
    if (!b) return [];
    const type = b.accountType ?? 'seller';
    const markets = MARKETS[b.region].slice(0, type === 'vendor' ? 2 : 1);
    const raw: unknown[] = markets.map(([countryCode, currencyCode, timezone, marketplace], n) => ({
      profileId: mockProfileId(call.brandId, n),
      countryCode,
      currencyCode,
      dailyBudget: 0,
      timezone,
      accountInfo: { marketplaceStringId: marketplace, id: 'A' + mockProfileId(call.brandId, n), type, name: b.name },
    }));
    raw.push({
      profileId: mockProfileId(call.brandId, 9),
      countryCode: markets[0][0],
      currencyCode: markets[0][1],
      timezone: markets[0][2],
      accountInfo: { id: 'LEGACY', type: 'seller', subType: 'AMAZON_ATTRIBUTION', name: b.name + ' (Attribution)' },
    });
    return eligibleProfiles(raw);
  },

  async listPublishers(call) {
    requireToken(call, 'the publishers');
    return MOCK_PUBLISHERS.map((p) => ({ ...p }));
  },

  async getTemplateTags(call, publisherIds, advertiserIds) {
    requireToken(call, 'the template tag');
    for (const id of publisherIds) {
      if (!MOCK_PUBLISHERS.some((p) => p.id === id)) {
        throw new AmazonRequestError('the template tag', 400, 'publisher not supported');
      }
    }
    const tagMap: Record<string, Record<string, string>> = {};
    for (const a of await pickAdvertisers(call, advertiserIds, 'the template tag')) {
      tagMap[a.advertiserId] = Object.fromEntries(
        publisherIds.map((id) => [
          id,
          `?maas=maas_adg_api_${fnv(a.advertiserId)}_static_9_${id}&ref_=aa_maas&tag=maas` +
            '&aa_campaignid={insertCampaignId}&aa_adgroupid={insertAdGroupId}&aa_creativeid={insertAdiD}',
        ]),
      );
    }
    return templateTagsOf({ advertiserAttributionTagMap: tagMap });
  },

  async listAdvertiserNames(call) {
    requireToken(call, 'the advertisers');
    return advertisersIn(call);
  },

  async streamPerformanceReport(call, range, filter, onRows) {
    requireToken(call, 'the performance report');
    const tags = await mockTags(call, range, filter);
    const entries = tags.flatMap((t) => entriesFor(t, range));
    const rows = entries.map((e) => normalizeReportEntry(e)).filter((r): r is ReportRow => !!r);
    // handed over in Amazon's page size, as the live client does
    for (let i = 0; i < rows.length; i += 5000) onRows(rows.slice(i, i + 5000));
    return rows.length;
  },

  async streamGroupReport(call, range, filter, level, onRows) {
    requireToken(call, 'the performance report');
    const tags = await mockTags(call, range, filter);
    // every tag's real figures summed per group and day; a group under 10 lifetime clicks is masked, as Amazon does
    const groupOf = (t: { campaignId: string; adGroupId: string }) =>
      level === 'CAMPAIGN' ? t.campaignId : t.campaignId + '/' + t.adGroupId;
    const lifetime = new Map<string, number>();
    for (const t of tags) {
      const key = `${t.campaignId}/${t.adGroupId}/${t.creativeId}`;
      const g = groupOf(t);
      lifetime.set(g, (lifetime.get(g) ?? 0) + lifetimeClicks(key, t.created, range.endDate, t.steady ?? false));
    }
    const sums = new Map<string, Record<string, unknown>>();
    for (const t of tags) {
      const g = groupOf(t);
      for (const e of entriesFor(t, range, false)) {
        const k = g + '|' + String(e.date);
        const cur = sums.get(k);
        if (!cur) {
          const rest = { ...e };
          delete rest.creativeId;
          delete rest.publisher;
          if (level === 'CAMPAIGN') delete rest.adGroupId;
          sums.set(k, rest);
          continue;
        }
        for (const m of REPORT_METRICS) cur[m] = Number(cur[m] ?? 0) + Number(e[m] ?? 0);
      }
    }
    const rows: GroupRow[] = [];
    for (const [k, e] of sums) {
      if ((lifetime.get(k.slice(0, k.lastIndexOf('|'))) ?? 0) < 10) for (const m of REPORT_METRICS) e[m] = 0;
      const row = normalizeGroupEntry(e, level);
      if (row) rows.push(row);
    }
    for (let i = 0; i < rows.length; i += 5000) onRows(rows.slice(i, i + 5000));
    return rows.length;
  },

  defaultPublisherId(placement) {
    return MOCK_DEFAULT_PUBLISHER[placement];
  },
};

export function mockClient(): AmazonClient {
  return mock;
}
