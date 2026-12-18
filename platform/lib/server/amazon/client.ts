/* AIC Creator Platform: talking to Amazon. Login with Amazon (LwA) for the brand's consent and tokens, and the Amazon
   Ads API for profiles, Attribution publishers, the non-macro template tag and the performance report. Plain fetch,
   no SDK, so it runs on Node and on Cloudflare Workers alike.

   - Every region has its own consent page, token endpoint and API host (NA, EU, FE).
   - Every request has a timeout, never follows a redirect (a bearer token must never be sent to another host), and
     retries on 429 and 5xx with backoff, waiting as long as Amazon's Retry-After asks when that's reasonable.
   - Failures are typed (revoked, auth, throttled, server, network, request, response), each with a fixed message
     that is safe to store and show. Tokens, codes and secrets never appear in a message or a log line.

   The AmazonClient interface is what the rest of the slice uses; mock.ts answers the same calls from fixtures when
   AMAZON_MODE=mock, and provider.ts picks one. */
import 'server-only';
import type { PLACEMENTS } from '@/db/schema';

export type Region = 'na' | 'eu' | 'fe';
export type Placement = (typeof PLACEMENTS)[number];

/** Amazon's consent page, per region */
export const LWA_AUTHORIZE: Record<Region, string> = {
  na: 'https://www.amazon.com/ap/oa',
  eu: 'https://eu.account.amazon.com/ap/oa',
  fe: 'https://apac.account.amazon.com/ap/oa',
};
/** Login with Amazon's token endpoint, per region */
export const LWA_TOKEN: Record<Region, string> = {
  na: 'https://api.amazon.com/auth/o2/token',
  eu: 'https://api.amazon.co.uk/auth/o2/token',
  fe: 'https://api.amazon.co.jp/auth/o2/token',
};
/** the Amazon Ads API host, per region */
export const ADS_API: Record<Region, string> = {
  na: 'https://advertising-api.amazon.com',
  eu: 'https://advertising-api-eu.amazon.com',
  fe: 'https://advertising-api-fe.amazon.com',
};
/** the scope Amazon lists for the Amazon Attribution API */
export const LWA_SCOPE = 'advertising::campaign_management';

/** the performance metrics we store (Amazon's names), promoted products and promoted plus brand halo ("total") */
export const REPORT_METRICS = [
  'Click-throughs',
  'attributedDetailPageViewsClicks14d',
  'attributedAddToCartClicks14d',
  'attributedPurchases14d',
  'unitsSold14d',
  'attributedSales14d',
  'attributedTotalDetailPageViewsClicks14d',
  'attributedTotalAddToCartClicks14d',
  'attributedTotalPurchases14d',
  'totalUnitsSold14d',
  'totalAttributedSales14d',
] as const;

/* ---- what the calls return ---- */

export interface TokenSet {
  accessToken: string;
  /** LwA sends one on the code exchange; a refresh may or may not send a new one */
  refreshToken: string | null;
  /** seconds */
  expiresIn: number;
}

export interface AmazonProfile {
  /** kept as a string: profile ids are 64-bit integers */
  profileId: string;
  countryCode: string;
  currencyCode: string;
  timezone: string;
  name: string;
  type: 'seller' | 'vendor' | 'agency';
  marketplaceId: string | null;
}

export interface AmazonPublisher {
  id: string;
  name: string;
  macroEnabled: boolean;
}

export interface AdvertiserName {
  advertiserId: string;
  name: string;
}

export interface TemplateTag {
  advertiserId: string;
  publisherId: string;
  /** "?maas=...&ref_=aa_maas&tag=maas&aa_campaignid={insertCampaignId}&aa_adgroupid=...&aa_creativeid=..." */
  tag: string;
}

/** one day of one tag (aa_campaignid, aa_adgroupid, aa_creativeid), as Amazon reports it */
export interface ReportRow {
  /** YYYY-MM-DD */
  date: string;
  campaignId: string;
  adGroupId: string;
  creativeId: string;
  publisher: string | null;
  clicks: number;
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  unitsSold: number;
  salesCents: number;
  totalDetailPageViews: number;
  totalAddToCarts: number;
  totalPurchases: number;
  totalUnitsSold: number;
  totalSalesCents: number;
}

/** the coarser report levels: a campaign (aa_campaignid) or an ad group (aa_campaignid plus aa_adgroupid, one per
    creator in an AIC campaign). Amazon hides a link under 10 lifetime clicks, but its clicks still count here. */
export type GroupLevel = 'CAMPAIGN' | 'ADGROUP';

/** one day of one campaign or ad group, as Amazon reports it. Ids and names both kept: we match on either, since
    our tag values are what Amazon shows as the campaign's and ad group's names. */
export type GroupRow = Omit<ReportRow, 'adGroupId' | 'creativeId' | 'publisher'> & {
  level: GroupLevel;
  campaignName: string | null;
  /** null at the CAMPAIGN level */
  adGroupId: string | null;
  adGroupName: string | null;
};

/** who a call is for: the brand's region and access token, the advertiser profile (Amazon-Advertising-API-Scope),
    and our brand id (the live client ignores it; the mock builds its fixtures from it) */
export interface AmazonCall {
  region: Region;
  accessToken: string;
  brandId: string;
  profileId?: string | null;
}
export type ProfileCall = AmazonCall & { profileId: string };

export interface AmazonClient {
  readonly mode: 'mock' | 'live';
  /** where to send the person to approve access (the mock sends them straight back to our callback) */
  authorizeUrl(region: Region, state: string, redirectUri: string): string;
  exchangeCode(region: Region, code: string, redirectUri: string): Promise<TokenSet>;
  refreshAccessToken(region: Region, refreshToken: string): Promise<TokenSet>;
  /** the brand's advertiser profiles, without Amazon's legacy AMAZON_ATTRIBUTION profiles */
  listProfiles(call: AmazonCall): Promise<AmazonProfile[]>;
  listPublishers(call: ProfileCall): Promise<AmazonPublisher[]>;
  /** the non-macro template tag per advertiser and publisher; every advertiser in the profile when none is given */
  getTemplateTags(call: ProfileCall, publisherIds: string[], advertiserIds?: string[]): Promise<TemplateTag[]>;
  /** advertiser names (GET /attribution/advertisers, which Amazon says it will retire: used for names only) */
  listAdvertiserNames(call: ProfileCall): Promise<AdvertiserName[]>;
  /** Daily PERFORMANCE rows grouped by CREATIVE for the dates given (YYYY-MM-DD, inclusive), for the advertisers
      given (all of the profile's when none). Each page goes to `onRows` as it arrives, so a large report is never
      held whole; answers the number of rows. The whole report has a deadline (about 10 minutes): past it, a
      retryable AmazonTimeoutError. */
  streamPerformanceReport(
    call: ProfileCall,
    range: { startDate: string; endDate: string },
    filter: { advertiserIds?: string[] } | undefined,
    onRows: (rows: ReportRow[]) => void,
  ): Promise<number>;
  /** The same report grouped by CAMPAIGN or ADGROUP: daily rows, streamed the same way. */
  streamGroupReport(
    call: ProfileCall,
    range: { startDate: string; endDate: string },
    filter: { advertiserIds?: string[] } | undefined,
    level: GroupLevel,
    onRows: (rows: GroupRow[]) => void,
  ): Promise<number>;
  /** a publisher to use when the admin hasn't chosen one for a placement: the mock's fixtures; live has none */
  defaultPublisherId(placement: Placement): string | null;
}

/* ---- errors ---- */

export type AmazonErrorKind =
  | 'revoked'
  | 'auth'
  | 'throttled'
  | 'server'
  | 'network'
  | 'request'
  | 'response'
  | 'incomplete'
  | 'config'
  | 'not-connected'
  | 'needs-choice';

/** A failure talking to Amazon. `message` is fixed text plus a status code: safe to store in sync_runs and show. */
export class AmazonError extends Error {
  readonly kind: AmazonErrorKind;
  readonly status: number | null;
  readonly retryAfterSec: number | null;
  /** Amazon's own words about the failure (cleaned), for the server log only: never stored or shown */
  readonly detail: string | null;
  constructor(
    kind: AmazonErrorKind,
    message: string,
    opts: { status?: number | null; retryAfterSec?: number | null; detail?: string | null } = {},
  ) {
    super(message);
    this.name = 'AmazonError';
    this.kind = kind;
    this.status = opts.status ?? null;
    this.retryAfterSec = opts.retryAfterSec ?? null;
    this.detail = opts.detail ?? null;
  }
  /** one line for the server log: the kind, the status and Amazon's cleaned text */
  logLine(): string {
    return [this.kind, this.status ?? '', this.detail ? JSON.stringify(this.detail) : ''].join(' ').trim();
  }
  /** worth trying again later (the job queue retries these) */
  get retryable(): boolean {
    return this.kind === 'throttled' || this.kind === 'server' || this.kind === 'network' || this.kind === 'incomplete';
  }
}

/** LwA refused the refresh token (invalid_grant): the brand removed AIC's access, or the token is dead */
export class AmazonRevokedError extends AmazonError {
  constructor() {
    super('revoked', 'Amazon no longer accepts this connection: the brand needs to reconnect Amazon Ads.');
  }
}
/** Amazon refused AIC's credentials or the access token (401, 403, invalid_client) */
export class AmazonAuthError extends AmazonError {
  constructor(what: string, status: number | null) {
    super('auth', `Amazon refused access to ${what}${status ? ' (HTTP ' + status + ')' : ''}.`, { status });
  }
}
export class AmazonThrottledError extends AmazonError {
  constructor(what: string, retryAfterSec: number | null) {
    super('throttled', `Amazon asked us to slow down while fetching ${what} (HTTP 429).`, {
      status: 429,
      retryAfterSec,
    });
  }
}
export class AmazonServerError extends AmazonError {
  constructor(what: string, status: number) {
    super('server', `Amazon had a server error while fetching ${what} (HTTP ${status}).`, { status });
  }
}
export class AmazonNetworkError extends AmazonError {
  constructor(what: string) {
    super('network', `Amazon didn't answer in time while fetching ${what}.`);
  }
}
export class AmazonRequestError extends AmazonError {
  constructor(what: string, status: number | null, detail?: string) {
    super('request', `Amazon refused the request for ${what}${status ? ' (HTTP ' + status + ')' : ''}.`, {
      status,
      detail: detail ? cleanDetail(detail) : null,
    });
  }
}
/** the whole report took longer than its deadline (retryable: the job tries again later) */
export class AmazonTimeoutError extends AmazonError {
  constructor(what: string) {
    super('network', `Amazon took too long to send ${what}.`);
  }
}
export class AmazonResponseError extends AmazonError {
  constructor(what: string) {
    super('response', `Amazon sent an answer for ${what} that AIC couldn't read.`);
  }
}
/** The report lacks figures Amazon gave before: an empty or cut-off answer, or another advertiser's report. Nothing is
    written, so what is stored stays (retryable: the next answer is usually whole). */
export class AmazonIncompleteError extends AmazonError {
  constructor() {
    super(
      'incomplete',
      'Amazon’s report was missing most of the figures it gave before, so nothing was changed. If the Amazon account or advertiser was just changed, choose the one this brand’s links were made with.',
    );
  }
}
export class AmazonConfigError extends AmazonError {
  constructor() {
    super('config', 'Amazon Ads is not set up on this server (AMAZON_CLIENT_ID and AMAZON_CLIENT_SECRET).');
  }
}
/** the profile holds several advertisers and nobody has said which one runs the brand */
export class AmazonNeedsAdvertiserError extends AmazonError {
  constructor() {
    super(
      'needs-choice',
      'Choose which advertiser in the Amazon Ads profile runs this brand (brand settings, Amazon Ads).',
    );
  }
}
export class AmazonNotConnectedError extends AmazonError {
  constructor() {
    super('not-connected', 'Amazon Ads is not connected for this brand.');
  }
}

/* ---- reading Amazon's answers ---- */

/** Amazon's text made safe for one log line: printable, short, and no token-shaped values */
function cleanDetail(raw: string): string {
  return (
    raw
      .replace(/[^\x20-\x7E]+/g, ' ')
      // anything shaped like an LwA token, in case Amazon ever echoes one back
      .replace(/Atz[ar]\|\S+/g, '[token]')
      .trim()
      .slice(0, 160)
  );
}

/** a short, single-line, printable piece of Amazon's error text (their "details"), for an error message */
function detailOf(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const b = body as Record<string, unknown>;
  const raw = [b.details, b.message, b.error_description, b.code].find((v) => typeof v === 'string') as
    string | undefined;
  if (!raw) return undefined;
  const clean = cleanDetail(raw);
  return clean || undefined;
}

/** whole counts from a report value (a number or a numeric string), within Postgres integer range */
export function toCount(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : 0;
  if (!Number.isFinite(n)) return 0;
  return Math.max(-2_147_483_648, Math.min(2_147_483_647, Math.round(n)));
}

/** money in local currency (12.5, "12.50") as integer cents, without floating point drift for strings */
export function toCents(v: unknown): number {
  // one rule for both: a number is written out to 6 decimals first, then read like a string, so 1.005 and
  // "1.005" both give 101 (half up on the amount, the sign kept: -0.005 gives -1)
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return 0;
    v = v.toFixed(6);
  }
  if (typeof v !== 'string') return 0;
  const m = /^\s*([-+])?(\d{1,13})(?:\.(\d*))?\s*$/.exec(v);
  if (!m) return 0;
  const frac = (m[3] ?? '') + '000';
  const cents = Number(m[2]) * 100 + Number(frac.slice(0, 2)) + (Number(frac[2]) >= 5 ? 1 : 0);
  return m[1] === '-' && cents !== 0 ? -cents : cents;
}

/** "20261207" or "2026-12-07" to "2026-12-07"; null when it isn't a real date */
export function toIsoDay(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  const t = Date.parse(iso + 'T00:00:00Z');
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== iso ? null : iso;
}

function idOf(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s && s.length <= 255 ? s : null;
}

/** One report entry as Amazon sends it (dimensions plus metrics named as in REPORT_METRICS) to a ReportRow.
    `fallbackDate` is used when the entry has no date (a one-day request). Null when it can't be placed. */
export function normalizeReportEntry(raw: unknown, fallbackDate?: string): ReportRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const date = toIsoDay(r.date) ?? fallbackDate ?? null;
  const campaignId = idOf(r.campaignId);
  const adGroupId = idOf(r.adGroupId ?? r.adgroupId);
  const creativeId = idOf(r.creativeId ?? r.creativeid);
  if (!date || !campaignId || !adGroupId || !creativeId) return null;
  return {
    date,
    campaignId,
    adGroupId,
    creativeId,
    publisher: typeof r.publisher === 'string' ? r.publisher.slice(0, 200) : null,
    clicks: toCount(r['Click-throughs']),
    detailPageViews: toCount(r.attributedDetailPageViewsClicks14d),
    addToCarts: toCount(r.attributedAddToCartClicks14d),
    purchases: toCount(r.attributedPurchases14d),
    unitsSold: toCount(r.unitsSold14d),
    salesCents: toCents(r.attributedSales14d),
    totalDetailPageViews: toCount(r.attributedTotalDetailPageViewsClicks14d),
    totalAddToCarts: toCount(r.attributedTotalAddToCartClicks14d),
    totalPurchases: toCount(r.attributedTotalPurchases14d),
    totalUnitsSold: toCount(r.totalUnitsSold14d),
    totalSalesCents: toCents(r.totalAttributedSales14d),
  };
}

const nameOf = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 255) : null);

/** One CAMPAIGN or ADGROUP report entry to a GroupRow; null when it can't be placed (no date, or no campaign, or no
    ad group at the ADGROUP level). Ids or names are accepted, whichever Amazon sends. */
export function normalizeGroupEntry(raw: unknown, level: GroupLevel, fallbackDate?: string): GroupRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const date = toIsoDay(r.date) ?? fallbackDate ?? null;
  const campaignId = idOf(r.campaignId ?? r.campaignid);
  const campaignName = nameOf(r.campaignName ?? r.campaignname);
  const adGroupId = level === 'ADGROUP' ? idOf(r.adGroupId ?? r.adgroupId ?? r.adgroupid) : null;
  const adGroupName = level === 'ADGROUP' ? nameOf(r.adGroupName ?? r.adgroupName ?? r.adgroupname) : null;
  if (!date || !(campaignId || campaignName)) return null;
  if (level === 'ADGROUP' && !(adGroupId || adGroupName)) return null;
  return {
    level,
    date,
    campaignId: campaignId ?? campaignName!,
    campaignName,
    adGroupId: level === 'ADGROUP' ? (adGroupId ?? adGroupName) : null,
    adGroupName,
    clicks: toCount(r['Click-throughs']),
    detailPageViews: toCount(r.attributedDetailPageViewsClicks14d),
    addToCarts: toCount(r.attributedAddToCartClicks14d),
    purchases: toCount(r.attributedPurchases14d),
    unitsSold: toCount(r.unitsSold14d),
    salesCents: toCents(r.attributedSales14d),
    totalDetailPageViews: toCount(r.attributedTotalDetailPageViewsClicks14d),
    totalAddToCarts: toCount(r.attributedTotalAddToCartClicks14d),
    totalPurchases: toCount(r.attributedTotalPurchases14d),
    totalUnitsSold: toCount(r.totalUnitsSold14d),
    totalSalesCents: toCents(r.totalAttributedSales14d),
  };
}

/** "YYYY-MM-DD" to Amazon's "YYYYMMDD" */
export const amazonDay = (iso: string) => iso.replace(/-/g, '');

export function addDays(iso: string, n: number): string {
  return new Date(Date.parse(iso + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
}

/** profiles Amazon lists, minus the legacy AMAZON_ATTRIBUTION ones and anything that isn't an advertiser account */
export function eligibleProfiles(raw: unknown): AmazonProfile[] {
  if (!Array.isArray(raw)) return [];
  const out: AmazonProfile[] = [];
  // Attribution-subtype profiles are set aside: used only when the account has no other profile (an advertiser on
  // Amazon Attribution without Sponsored Ads may have nothing else), so the advertiser lookup can still try them
  const attributionOnly: AmazonProfile[] = [];
  for (const p of raw) {
    if (!p || typeof p !== 'object') continue;
    const r = p as Record<string, unknown>;
    const info = (r.accountInfo && typeof r.accountInfo === 'object' ? r.accountInfo : {}) as Record<string, unknown>;
    const into = info.subType === 'AMAZON_ATTRIBUTION' ? attributionOnly : out;
    const type = info.type;
    if (type !== 'seller' && type !== 'vendor' && type !== 'agency') continue;
    const profileId = typeof r.profileId === 'string' || typeof r.profileId === 'number' ? String(r.profileId) : '';
    if (!/^\d{1,20}$/.test(profileId)) continue;
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
    into.push({
      profileId,
      countryCode: text(r.countryCode, 8),
      currencyCode: text(r.currencyCode, 8),
      timezone: text(r.timezone, 64),
      name: text(info.name, 200) || 'Amazon Ads profile ' + profileId,
      type,
      marketplaceId: typeof info.marketplaceStringId === 'string' ? info.marketplaceStringId.slice(0, 40) : null,
    });
  }
  return out.length ? out : attributionOnly;
}

/** the non-macro template tags in either shape Amazon documents: { advertiserAttributionTagMap: {...} } or the
    map itself ({ advertiserId: { publisherId: tag } }) */
export function templateTagsOf(raw: unknown): TemplateTag[] {
  if (!raw || typeof raw !== 'object') return [];
  const r = raw as Record<string, unknown>;
  const map = (
    r.advertiserAttributionTagMap && typeof r.advertiserAttributionTagMap === 'object'
      ? r.advertiserAttributionTagMap
      : r
  ) as Record<string, unknown>;
  const out: TemplateTag[] = [];
  for (const [advertiserId, byPublisher] of Object.entries(map)) {
    if (!byPublisher || typeof byPublisher !== 'object') continue;
    for (const [publisherId, tag] of Object.entries(byPublisher as Record<string, unknown>)) {
      if (typeof tag === 'string' && tag.length <= 2000) out.push({ advertiserId, publisherId, tag });
    }
  }
  return out;
}

/** the whole report as one list (for small reports and tests; the sync folds pages as they arrive instead) */
export async function collectPerformanceReport(
  client: AmazonClient,
  call: ProfileCall,
  range: { startDate: string; endDate: string },
  filter?: { advertiserIds?: string[] },
): Promise<ReportRow[]> {
  const out: ReportRow[] = [];
  await client.streamPerformanceReport(call, range, filter, (rows) => {
    for (const r of rows) out.push(r);
  });
  return out;
}

/* ---- the live client ---- */

export interface LiveClientOptions {
  clientId: string;
  clientSecret: string;
  /** swapped in tests */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  /** tries per request, including the first */
  maxAttempts?: number;
  /** the whole report's time limit (default 10 minutes) */
  reportDeadlineMs?: number;
  /** swapped in tests */
  now?: () => number;
}

/** the longest Retry-After we wait for inside one request; longer and the job queue retries later instead */
const MAX_INLINE_WAIT_SEC = 30;
const REPORT_PAGE = 5000;
const MAX_REPORT_PAGES = 400;

function retryAfterSec(h: string | null, now = Date.now()): number | null {
  if (!h) return null;
  const s = h.trim();
  if (/^\d{1,6}$/.test(s)) return Number(s);
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : Math.max(0, Math.ceil((t - now) / 1000));
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function liveClient(opts: LiveClientOptions): AmazonClient {
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const maxAttempts = opts.maxAttempts ?? 4;
  const reportDeadlineMs = opts.reportDeadlineMs ?? 10 * 60_000;
  const clock = opts.now ?? Date.now;
  if (!opts.clientId || !opts.clientSecret) throw new AmazonConfigError();

  const backoff = (attempt: number) => Math.min(8000, 500 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 250);

  /** one request with timeout, no redirects, and retries. `retryNetwork` is false for the code exchange: a code is
      single use, so a request that may have reached Amazon is never sent twice. */
  async function send(
    url: string,
    init: RequestInit,
    what: string,
    retryNetwork = true,
    deadline?: number,
  ): Promise<Response> {
    const left = () => (deadline === undefined ? Infinity : deadline - clock());
    const pause = async (ms: number) => {
      if (ms >= left()) throw new AmazonTimeoutError(what);
      await sleep(ms);
    };
    for (let attempt = 1; ; attempt++) {
      if (left() <= 0) throw new AmazonTimeoutError(what);
      let res: Response;
      try {
        res = await doFetch(url, {
          ...init,
          redirect: 'error',
          signal: AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, left()))),
        });
      } catch {
        if (left() <= 0) throw new AmazonTimeoutError(what);
        if (retryNetwork && attempt < maxAttempts) {
          await pause(backoff(attempt));
          continue;
        }
        throw new AmazonNetworkError(what);
      }
      if (res.status === 429 || res.status >= 500) {
        const wait = retryAfterSec(res.headers.get('retry-after'));
        await res.body?.cancel().catch(() => {});
        if (attempt < maxAttempts && (wait === null || wait <= MAX_INLINE_WAIT_SEC)) {
          await pause(wait !== null ? wait * 1000 : backoff(attempt));
          continue;
        }
        throw res.status === 429 ? new AmazonThrottledError(what, wait) : new AmazonServerError(what, res.status);
      }
      return res;
    }
  }

  async function token(region: Region, form: Record<string, string>, refreshing: boolean): Promise<TokenSet> {
    const what = refreshing ? 'a new access token' : 'the sign-in code';
    const res = await send(
      LWA_TOKEN[region],
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', Accept: 'application/json' },
        body: new URLSearchParams({ ...form, client_id: opts.clientId, client_secret: opts.clientSecret }).toString(),
      },
      what,
      refreshing,
    );
    const body = (await readJson(res)) as Record<string, unknown> | null | undefined;
    if (!res.ok) {
      const code = body && typeof body.error === 'string' ? body.error : '';
      if (code === 'invalid_grant') {
        if (refreshing) throw new AmazonRevokedError();
        throw new AmazonRequestError(what, res.status, 'the code expired or was already used');
      }
      if (code === 'invalid_client' || code === 'unauthorized_client' || res.status === 401) {
        throw new AmazonAuthError("AIC's Login with Amazon app", res.status);
      }
      throw new AmazonRequestError(what, res.status, code ? code.replace(/[^a-z_]/gi, '').slice(0, 40) : undefined);
    }
    if (!body || typeof body.access_token !== 'string' || !body.access_token) throw new AmazonResponseError(what);
    const expires = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600;
    return {
      accessToken: body.access_token,
      refreshToken: typeof body.refresh_token === 'string' && body.refresh_token ? body.refresh_token : null,
      expiresIn: Math.min(expires, 24 * 3600),
    };
  }

  async function api(
    call: AmazonCall,
    method: 'GET' | 'POST',
    path: string,
    what: string,
    body?: unknown,
    deadline?: number,
  ): Promise<{ text: string }> {
    const headers: Record<string, string> = {
      Authorization: 'Bearer ' + call.accessToken,
      'Amazon-Advertising-API-ClientId': opts.clientId,
      Accept: 'application/json',
    };
    if (call.profileId) headers['Amazon-Advertising-API-Scope'] = call.profileId;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await send(
      ADS_API[call.region] + path,
      {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      what,
      true,
      deadline,
    );
    const text = await res.text();
    if (res.ok) return { text };
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    if (res.status === 401 || res.status === 403) throw new AmazonAuthError(what, res.status);
    throw new AmazonRequestError(what, res.status, detailOf(parsed));
  }

  const parse = (text: string, what: string): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      throw new AmazonResponseError(what);
    }
  };

  /** every page of one report request; `onPage` answers false to stop early */
  async function reportPages(
    call: ProfileCall,
    groupBy: 'CREATIVE' | GroupLevel,
    startDate: string,
    endDate: string,
    advertiserIds: string[] | undefined,
    deadline: number,
    onPage: (entries: unknown[]) => boolean | void,
  ): Promise<void> {
    let cursorId: string | null = '';
    const seen = new Set<string>();
    for (let page = 0; page < MAX_REPORT_PAGES; page++) {
      const { text } = await api(
        call,
        'POST',
        '/attribution/report',
        'the performance report',
        {
          reportType: 'PERFORMANCE',
          groupBy,
          startDate: amazonDay(startDate),
          endDate: amazonDay(endDate),
          count: REPORT_PAGE,
          metrics: REPORT_METRICS.join(','),
          ...(advertiserIds?.length ? { advertiserIds: advertiserIds.join(',') } : {}),
          cursorId,
        },
        deadline,
      );
      const body = parse(text, 'the performance report') as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') throw new AmazonResponseError('the performance report');
      const reports = body.reports;
      if (reports !== undefined && !Array.isArray(reports)) throw new AmazonResponseError('the performance report');
      const entries = (reports as unknown[] | undefined) ?? [];
      if (onPage(entries) === false) return;
      const next = typeof body.cursorId === 'string' && body.cursorId ? body.cursorId : null;
      if (!next || !entries.length) return;
      // a cursor Amazon already gave us would loop forever
      if (seen.has(next)) throw new AmazonResponseError('the performance report');
      seen.add(next);
      cursorId = next;
    }
    throw new AmazonResponseError('the performance report (too many pages)');
  }

  /** one report, streamed: rows without a date mean Amazon summed the range, so then it is asked one day at a time
      (each row then has its day) */
  async function streamReport<T extends { date: string }>(
    call: ProfileCall,
    groupBy: 'CREATIVE' | GroupLevel,
    range: { startDate: string; endDate: string },
    filter: { advertiserIds?: string[] } | undefined,
    normalize: (entry: unknown, fallbackDate?: string) => T | null,
    onRows: (rows: T[]) => void,
  ): Promise<number> {
    const advertisers = filter?.advertiserIds;
    const deadline = clock() + reportDeadlineMs;
    const oneDay = range.startDate === range.endDate;
    let total = 0;
    let first = true;
    let summed = false;
    // entries that can't be placed are left out; the first one's field names (never its values) go to the log
    let dropped = 0;
    let droppedKeys = '';
    const drop = (e: unknown) => {
      if (!dropped++ && e && typeof e === 'object') droppedKeys = Object.keys(e).slice(0, 30).join(',');
    };
    await reportPages(call, groupBy, range.startDate, range.endDate, advertisers, deadline, (entries) => {
      if (first && !oneDay && entries.some((e) => !normalize(e) && normalize(e, range.startDate))) {
        summed = true;
        return false;
      }
      first = false;
      const rows: T[] = [];
      for (const e of entries) {
        const row = normalize(e, oneDay ? range.startDate : undefined);
        if (row) rows.push(row);
        else if (!oneDay && normalize(e, range.startDate)) {
          throw new AmazonResponseError('the performance report (rows without a date)');
        } else drop(e);
      }
      if (rows.length) onRows(rows);
      total += rows.length;
    });
    if (summed) {
      for (let d = range.startDate; d <= range.endDate; d = addDays(d, 1)) {
        await reportPages(call, groupBy, d, d, advertisers, deadline, (entries) => {
          const rows: T[] = [];
          for (const e of entries) {
            const row = normalize(e, d);
            if (row) rows.push({ ...row, date: d });
            else drop(e);
          }
          if (rows.length) onRows(rows);
          total += rows.length;
        });
      }
    }
    // every entry unreadable: Amazon changed the report's shape, and an "empty" report would erase what is stored
    if (dropped && !total) throw new AmazonResponseError('the performance report');
    if (dropped) {
      console.warn(
        `[amazon] ${groupBy} report: left out ${dropped} entries it could not place (fields: ${droppedKeys})`,
      );
    }
    return total;
  }

  return {
    mode: 'live',

    authorizeUrl(region, state, redirectUri) {
      const u = new URL(LWA_AUTHORIZE[region]);
      u.searchParams.set('client_id', opts.clientId);
      u.searchParams.set('scope', LWA_SCOPE);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('state', state);
      return u.toString();
    },

    exchangeCode(region, code, redirectUri) {
      return token(region, { grant_type: 'authorization_code', code, redirect_uri: redirectUri }, false);
    },

    refreshAccessToken(region, refreshToken) {
      return token(region, { grant_type: 'refresh_token', refresh_token: refreshToken }, true);
    },

    async listProfiles(call) {
      const { text } = await api({ ...call, profileId: null }, 'GET', '/v2/profiles', 'the advertiser profiles');
      // profile ids are 64-bit: keep them as strings before JSON.parse can round them
      return eligibleProfiles(parse(text.replace(/"profileId"\s*:\s*(\d+)/g, '"profileId":"$1"'), 'the profiles'));
    },

    async listPublishers(call) {
      const { text } = await api(call, 'GET', '/attribution/publishers', 'the publishers');
      const body = parse(text, 'the publishers') as Record<string, unknown> | null;
      // Amazon's spec names the list "publisher"; some clients document "publishers": take either, or a bare array
      const list =
        body && Array.isArray(body.publisher)
          ? body.publisher
          : body && Array.isArray(body.publishers)
            ? body.publishers
            : Array.isArray(body)
              ? body
              : null;
      if (!list) throw new AmazonResponseError('the publishers');
      const out: AmazonPublisher[] = [];
      for (const p of list as Record<string, unknown>[]) {
        const id = p && (typeof p.id === 'string' || typeof p.id === 'number') ? String(p.id) : '';
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) continue;
        out.push({
          id,
          name: typeof p.name === 'string' ? p.name.slice(0, 120) : id,
          macroEnabled: p.macroEnabled === true,
        });
      }
      return out;
    },

    async getTemplateTags(call, publisherIds, advertiserIds) {
      const q = new URLSearchParams();
      for (const id of publisherIds) q.append('publisherIds', id);
      for (const id of advertiserIds ?? []) q.append('advertiserIds', id);
      const { text } = await api(
        call,
        'GET',
        '/attribution/tags/nonMacroTemplateTag?' + q.toString(),
        'the template tag',
      );
      const tags = templateTagsOf(parse(text, 'the template tag'));
      return advertiserIds?.length ? tags.filter((t) => advertiserIds.includes(t.advertiserId)) : tags;
    },

    async listAdvertiserNames(call) {
      const { text } = await api(call, 'GET', '/attribution/advertisers', 'the advertisers');
      const body = parse(text, 'the advertisers') as Record<string, unknown> | null;
      const list = body && Array.isArray(body.advertisers) ? (body.advertisers as Record<string, unknown>[]) : [];
      return list
        .filter((a) => a && (typeof a.advertiserId === 'string' || typeof a.advertiserId === 'number'))
        .map((a) => ({
          advertiserId: String(a.advertiserId),
          name: typeof a.advertiserName === 'string' ? a.advertiserName.slice(0, 200) : String(a.advertiserId),
        }));
    },

    streamPerformanceReport(call, range, filter, onRows) {
      return streamReport(call, 'CREATIVE', range, filter, (e, d) => normalizeReportEntry(e, d), onRows);
    },

    streamGroupReport(call, range, filter, level, onRows) {
      return streamReport(call, level, range, filter, (e, d) => normalizeGroupEntry(e, level, d), onRows);
    },

    defaultPublisherId() {
      return null;
    },
  };
}
