/* AIC Creator Platform: talking to Meta (Instagram and Facebook). Read only: profiles, Pages, media and insights.

   Two ways in, both offered on Creator > Accounts:
   - Instagram login (Instagram API with Instagram login, graph.instagram.com): adds the one professional account
     signed in with. Scopes: instagram_business_basic, instagram_business_manage_insights. The token lasts 60 days
     and is refreshed by the daily sync once it is a day old.
   - Facebook login (graph.facebook.com): adds the Pages the person manages and the Instagram accounts linked to
     them. Scopes: instagram_basic, instagram_manage_insights, pages_show_list, pages_read_engagement,
     business_management (read_insights is refused for this app type, so Facebook Page videos show likes and
     comments, not views). The user token is exchanged for a 60-day one; each Page's token made from it doesn't
     expire, and both the Page and its linked Instagram account are read with the Page token.

   Tokens travel in the Authorization header, never in a URL we build (except the token exchanges, which Meta
   defines as query calls). Calls to graph.facebook.com carry appsecret_proof. Meta's own error text is never logged
   or shown: errors keep the HTTP status and Meta's numeric codes only. Every call has a 15 second timeout. */
import 'server-only';

export const GRAPH_VERSION = 'v23.0';
const FB = 'https://graph.facebook.com/' + GRAPH_VERSION;
const IG = 'https://graph.instagram.com/' + GRAPH_VERSION;
const TIMEOUT_MS = 15_000;

export type LoginKind = 'instagram' | 'facebook';

export const SCOPES: Record<LoginKind, string[]> = {
  instagram: ['instagram_business_basic', 'instagram_business_manage_insights'],
  facebook: [
    'instagram_basic',
    'instagram_manage_insights',
    'pages_show_list',
    'pages_read_engagement',
    'business_management',
  ],
};

/** what a login must have been granted to be any use; anything less comes back as 'missing-permissions' */
export const REQUIRED: Record<LoginKind, string[]> = {
  instagram: ['instagram_business_basic'],
  facebook: ['pages_show_list', 'pages_read_engagement'],
};

export type MetaErrorKind = 'auth' | 'rate' | 'permission' | 'other';

/** a failed Meta call: the status and Meta's codes, never its message */
export class MetaError extends Error {
  constructor(
    public readonly kind: MetaErrorKind,
    public readonly status: number,
    public readonly code?: number,
    public readonly subcode?: number,
  ) {
    super('Meta call failed (' + kind + ')');
  }
  logLine(): string {
    return `${this.kind} status ${this.status} code ${this.code ?? '-'}/${this.subcode ?? '-'}`;
  }
}

export interface MetaTokens {
  token: string;
  /** null when it doesn't expire */
  expiresAt: Date | null;
  /** Instagram's user id or the app-scoped Facebook user id */
  userId: string;
  scopes: string[];
}

export interface MetaIgAccount {
  externalId: string;
  username: string;
  name: string;
  followers: number;
}

export interface MetaPage {
  externalId: string;
  name: string;
  followers: number;
  pageToken: string;
  instagram: MetaIgAccount | null;
}

export interface MetaMedia {
  externalId: string;
  mediaType: string;
  caption: string;
  permalink: string | null;
  thumbnailUrl: string | null;
  postedAt: string;
  lengthSec: number | null;
  /** Instagram: the counts, when the media list carried them */
  likes?: number;
  comments?: number;
}

export interface MetaInsights {
  views: number;
  reach: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  avgWatchMs: number | null;
}

/** where a media call goes: an Instagram account through Instagram login or a Page token, or a Facebook Page */
export interface MediaCall {
  via: 'instagram' | 'facebook';
  token: string;
  /** the Instagram account id or the Page id */
  id: string;
}

export interface MetaClient {
  /** null when this way in isn't set up (no Instagram app id) */
  authorizeUrl(kind: LoginKind, state: string, redirectUri: string): string | null;
  exchangeCode(kind: LoginKind, code: string, redirectUri: string): Promise<MetaTokens>;
  /** Instagram tokens only: a fresh 60-day token; Facebook user tokens can't be refreshed (Page tokens don't expire) */
  refreshInstagramToken(token: string): Promise<{ token: string; expiresAt: Date | null }>;
  /** the person's name on the login: the Facebook name, or the Instagram username */
  loginName(kind: LoginKind, token: string): Promise<string>;
  instagramSelf(token: string): Promise<MetaIgAccount>;
  facebookPages(token: string): Promise<MetaPage[]>;
  /** an account's follower count now */
  followers(call: MediaCall, kind: 'instagram' | 'page'): Promise<number>;
  /** an account's media posted since `since`, newest first */
  media(call: MediaCall, kind: 'instagram' | 'page', since: Date): Promise<MetaMedia[]>;
  insights(call: MediaCall, kind: 'instagram' | 'page', media: MetaMedia): Promise<MetaInsights>;
}

/* ---- the live client ---- */

interface LiveConfig {
  appId: string;
  appSecret: string;
  instagramAppId?: string;
  instagramAppSecret?: string;
  fetch?: typeof fetch;
}

type GraphErrorBody = { error?: { code?: number; error_subcode?: number; type?: string } };

function classify(status: number, body: GraphErrorBody): MetaError {
  const code = body.error?.code;
  const sub = body.error?.error_subcode;
  let kind: MetaErrorKind = 'other';
  // only a refused token is 'auth' (it expires the login): Meta also labels ordinary mistakes (#100, a metric a media
  // type doesn't have) OAuthException, and those must never cost the creator their login
  if (code === 190 || code === 102 || (status === 401 && code === undefined)) kind = 'auth';
  if (code === 4 || code === 17 || code === 32 || code === 613 || status === 429) kind = 'rate';
  if (code === 10 || (code !== undefined && code >= 200 && code < 300)) kind = 'permission';
  return new MetaError(kind, status, code, sub);
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);

async function hmacHex(key: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(data)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function liveClient(cfg: LiveConfig): MetaClient {
  const f = cfg.fetch ?? fetch;

  async function call<T>(url: string, init: RequestInit & { token?: string } = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    if (init.token) headers.set('Authorization', 'Bearer ' + init.token);
    let res: Response;
    try {
      res = await f(url, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
    } catch {
      throw new MetaError('other', 0);
    }
    const text = await res.text();
    let body: unknown = null;
    try {
      // Meta's ids can pass 2^53: read them as text so a 17-digit id isn't rounded on the way in
      body = text ? JSON.parse(text.replace(/"(id|user_id)"\s*:\s*(\d{15,})/g, '"$1":"$2"')) : null;
    } catch {
      body = null;
    }
    if (!res.ok || (body && typeof body === 'object' && 'error' in body)) {
      throw classify(res.status, (body ?? {}) as GraphErrorBody);
    }
    return body as T;
  }

  /** a graph.facebook.com GET with the token in the header and appsecret_proof in the query */
  async function fb<T>(path: string, token: string, params: Record<string, string> = {}): Promise<T> {
    const u = new URL(path.startsWith('http') ? path : FB + path);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    if (!u.searchParams.has('appsecret_proof'))
      u.searchParams.set('appsecret_proof', await hmacHex(cfg.appSecret, token));
    return call<T>(u.toString(), { token });
  }

  async function ig<T>(path: string, token: string, params: Record<string, string> = {}): Promise<T> {
    const u = new URL(path.startsWith('http') ? path : IG + path);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return call<T>(u.toString(), { token });
  }

  const get = (call: MediaCall) => (call.via === 'instagram' ? ig : fb);

  /** follows Meta's paging until `stop` says enough, at most `pages` pages */
  async function paged<R>(
    first: () => Promise<{ data?: R[]; paging?: { next?: string } }>,
    next: (url: string) => Promise<{ data?: R[]; paging?: { next?: string } }>,
    stop: (row: R) => boolean,
    pages = 4,
  ): Promise<R[]> {
    const out: R[] = [];
    let page = await first();
    for (let i = 0; i < pages; i++) {
      for (const row of page.data ?? []) {
        if (stop(row)) return out;
        out.push(row);
      }
      if (!page.paging?.next) break;
      // Meta's next-page link carries our token when fetched: follow it only to Meta's own Graph hosts
      const host = new URL(page.paging.next).hostname;
      if (host !== 'graph.facebook.com' && host !== 'graph.instagram.com') break;
      page = await next(page.paging.next);
    }
    return out;
  }

  const expiry = (expiresIn: unknown) => {
    const s = num(expiresIn);
    return s > 0 ? new Date(Date.now() + s * 1000) : null;
  };

  return {
    authorizeUrl(kind, state, redirectUri) {
      if (kind === 'instagram') {
        if (!cfg.instagramAppId) return null;
        const u = new URL('https://www.instagram.com/oauth/authorize');
        u.searchParams.set('client_id', cfg.instagramAppId);
        u.searchParams.set('redirect_uri', redirectUri);
        u.searchParams.set('response_type', 'code');
        u.searchParams.set('scope', SCOPES.instagram.join(','));
        u.searchParams.set('state', state);
        return u.toString();
      }
      const u = new URL('https://www.facebook.com/' + GRAPH_VERSION + '/dialog/oauth');
      u.searchParams.set('client_id', cfg.appId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('scope', SCOPES.facebook.join(','));
      // asks again for anything the person unticked last time
      u.searchParams.set('auth_type', 'rerequest');
      u.searchParams.set('state', state);
      return u.toString();
    },

    async exchangeCode(kind, code, redirectUri) {
      if (kind === 'instagram') {
        const form = new URLSearchParams({
          client_id: cfg.instagramAppId ?? '',
          client_secret: cfg.instagramAppSecret ?? '',
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
          code,
        });
        type Short = { access_token?: string; user_id?: string | number; permissions?: string | string[] };
        const raw = await call<Short & { data?: Short[] }>('https://api.instagram.com/oauth/access_token', {
          method: 'POST',
          body: form,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        });
        const short = raw.data?.[0] ?? raw;
        if (!short.access_token || short.user_id === undefined) throw new MetaError('other', 200);
        const long = await call<{ access_token?: string; expires_in?: number }>(
          'https://graph.instagram.com/access_token?' +
            new URLSearchParams({
              grant_type: 'ig_exchange_token',
              client_secret: cfg.instagramAppSecret ?? '',
              access_token: short.access_token,
            }).toString(),
        );
        if (!long.access_token) throw new MetaError('other', 200);
        const perms = Array.isArray(short.permissions)
          ? short.permissions
          : String(short.permissions ?? '')
              .split(',')
              .filter(Boolean);
        return {
          token: long.access_token,
          expiresAt: expiry(long.expires_in),
          userId: String(short.user_id),
          scopes: perms.length ? perms : SCOPES.instagram,
        };
      }
      const short = await call<{ access_token?: string }>(
        FB +
          '/oauth/access_token?' +
          new URLSearchParams({
            client_id: cfg.appId,
            client_secret: cfg.appSecret,
            redirect_uri: redirectUri,
            code,
          }).toString(),
      );
      if (!short.access_token) throw new MetaError('other', 200);
      const long = await call<{ access_token?: string; expires_in?: number }>(
        FB +
          '/oauth/access_token?' +
          new URLSearchParams({
            grant_type: 'fb_exchange_token',
            client_id: cfg.appId,
            client_secret: cfg.appSecret,
            fb_exchange_token: short.access_token,
          }).toString(),
      );
      const token = long.access_token ?? short.access_token;
      const me = await fb<{ id?: string }>('/me', token, { fields: 'id' });
      const perms = await fb<{ data?: { permission: string; status: string }[] }>('/me/permissions', token);
      if (!me.id) throw new MetaError('other', 200);
      return {
        token,
        expiresAt: expiry(long.expires_in),
        userId: me.id,
        scopes: (perms.data ?? []).filter((p) => p.status === 'granted').map((p) => p.permission),
      };
    },

    async refreshInstagramToken(token) {
      const r = await call<{ access_token?: string; expires_in?: number }>(
        'https://graph.instagram.com/refresh_access_token?' +
          new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: token }).toString(),
      );
      if (!r.access_token) throw new MetaError('other', 200);
      return { token: r.access_token, expiresAt: expiry(r.expires_in) };
    },

    async loginName(kind, token) {
      if (kind === 'instagram') return '@' + (await this.instagramSelf(token)).username;
      const me = await fb<{ name?: string }>('/me', token, { fields: 'name' });
      return me.name ?? 'Facebook';
    },

    async instagramSelf(token) {
      const me = await ig<{
        user_id?: string | number;
        id?: string;
        username?: string;
        name?: string;
        followers_count?: number;
      }>('/me', token, { fields: 'user_id,username,name,followers_count' });
      return {
        externalId: String(me.user_id ?? me.id ?? ''),
        username: me.username ?? '',
        name: me.name ?? me.username ?? '',
        followers: num(me.followers_count),
      };
    },

    async facebookPages(token) {
      type Row = {
        id: string;
        name?: string;
        access_token?: string;
        followers_count?: number;
        instagram_business_account?: { id: string; username?: string; name?: string; followers_count?: number };
      };
      const rows = await paged<Row>(
        () =>
          fb('/me/accounts', token, {
            fields: 'id,name,access_token,followers_count,instagram_business_account{id,username,name,followers_count}',
            limit: '100',
          }),
        (next) => fb(next, token),
        () => false,
        5,
      );
      return rows
        .filter((r) => r.access_token)
        .map((r) => ({
          externalId: r.id,
          name: r.name ?? 'Facebook Page',
          followers: num(r.followers_count),
          pageToken: r.access_token!,
          instagram: r.instagram_business_account
            ? {
                externalId: r.instagram_business_account.id,
                username: r.instagram_business_account.username ?? '',
                name: r.instagram_business_account.name ?? r.instagram_business_account.username ?? '',
                followers: num(r.instagram_business_account.followers_count),
              }
            : null,
        }));
    },

    async followers(c, kind) {
      if (c.via === 'instagram' && kind === 'instagram') {
        return (
          (await ig<{ followers_count?: number }>('/me', c.token, { fields: 'followers_count' })).followers_count ?? 0
        );
      }
      return num(
        (await fb<{ followers_count?: number }>('/' + c.id, c.token, { fields: 'followers_count' })).followers_count,
      );
    },

    async media(c, kind, since) {
      const g = get(c);
      if (kind === 'instagram') {
        type Row = {
          id: string;
          caption?: string;
          media_type?: string;
          media_product_type?: string;
          permalink?: string;
          thumbnail_url?: string;
          media_url?: string;
          timestamp?: string;
          like_count?: number;
          comments_count?: number;
        };
        const path = c.via === 'instagram' ? '/me/media' : '/' + c.id + '/media';
        const rows = await paged<Row>(
          () =>
            g(path, c.token, {
              fields:
                'id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count',
              limit: '50',
            }),
          (next) => g(next, c.token),
          (r) => !!r.timestamp && new Date(r.timestamp) < since,
        );
        return rows.map((r) => ({
          externalId: r.id,
          mediaType: r.media_product_type === 'REELS' ? 'REELS' : (r.media_type ?? 'IMAGE'),
          caption: r.caption ?? '',
          permalink: r.permalink ?? null,
          thumbnailUrl: r.thumbnail_url ?? (r.media_type === 'IMAGE' ? (r.media_url ?? null) : null),
          postedAt: r.timestamp ?? new Date().toISOString(),
          lengthSec: null,
          likes: r.like_count,
          comments: r.comments_count,
        }));
      }
      type Row = {
        id: string;
        description?: string;
        permalink_url?: string;
        picture?: string;
        created_time?: string;
        length?: number;
      };
      const rows = await paged<Row>(
        () =>
          g('/' + c.id + '/videos', c.token, {
            fields: 'id,description,permalink_url,picture,created_time,length',
            since: String(Math.floor(since.getTime() / 1000)),
            limit: '50',
          }),
        (next) => g(next, c.token),
        (r) => !!r.created_time && new Date(r.created_time) < since,
      );
      return rows.map((r) => ({
        externalId: r.id,
        mediaType: 'VIDEO',
        caption: r.description ?? '',
        permalink: r.permalink_url
          ? r.permalink_url.startsWith('http')
            ? r.permalink_url
            : 'https://www.facebook.com' + r.permalink_url
          : null,
        thumbnailUrl: r.picture ?? null,
        postedAt: r.created_time ?? new Date().toISOString(),
        lengthSec: r.length ? Math.round(r.length) : null,
      }));
    },

    async insights(c, kind, m) {
      const g = get(c);
      const out: MetaInsights = { views: 0, reach: 0, likes: 0, comments: 0, shares: 0, saves: 0, avgWatchMs: null };
      type Metric = { name: string; values?: { value: unknown }[]; total_value?: { value: unknown } };
      type Insight = { data?: Metric[] };
      const value = (i: Metric) => num(i.total_value?.value ?? i.values?.[0]?.value);
      if (kind === 'instagram') {
        // the media list already brought the counts; ask only when it didn't
        const counts =
          m.likes !== undefined && m.comments !== undefined
            ? { like_count: m.likes, comments_count: m.comments }
            : await g<{ like_count?: number; comments_count?: number }>('/' + m.externalId, c.token, {
                fields: 'like_count,comments_count',
              });
        out.likes = num(counts.like_count);
        out.comments = num(counts.comments_count);
        const metrics = ['views', 'reach', 'shares', 'saved'];
        if (m.mediaType === 'REELS') metrics.push('ig_reels_avg_watch_time');
        try {
          const r = await g<Insight>('/' + m.externalId + '/insights', c.token, { metric: metrics.join(',') });
          for (const i of r.data ?? []) {
            if (i.name === 'views') out.views = value(i);
            if (i.name === 'reach') out.reach = value(i);
            if (i.name === 'shares') out.shares = value(i);
            if (i.name === 'saved') out.saves = value(i);
            if (i.name === 'ig_reels_avg_watch_time') out.avgWatchMs = value(i);
          }
        } catch (err) {
          // insights aren't available on every media type (an album, a story); the counts above still stand
          if (!(err instanceof MetaError) || err.kind === 'auth' || err.kind === 'rate') throw err;
        }
        return out;
      }
      try {
        const counts = await g<{
          likes?: { summary?: { total_count?: number } };
          comments?: { summary?: { total_count?: number } };
        }>('/' + m.externalId, c.token, { fields: 'likes.summary(true).limit(0),comments.summary(true).limit(0)' });
        out.likes = num(counts.likes?.summary?.total_count);
        out.comments = num(counts.comments?.summary?.total_count);
      } catch (err) {
        // counts on a Page's videos may need a permission AIC doesn't ask for: the post itself still counts
        if (!(err instanceof MetaError) || err.kind === 'auth' || err.kind === 'rate') throw err;
      }
      try {
        const r = await g<Insight>('/' + m.externalId + '/video_insights', c.token, {
          metric: 'total_video_views,total_video_impressions_unique,total_video_avg_time_watched',
        });
        for (const i of r.data ?? []) {
          if (i.name === 'total_video_views') out.views = value(i);
          if (i.name === 'total_video_impressions_unique') out.reach = value(i);
          if (i.name === 'total_video_avg_time_watched') out.avgWatchMs = value(i);
        }
      } catch (err) {
        // Page video views need read_insights; without it the likes and comments above still stand
        if (!(err instanceof MetaError) || err.kind === 'auth' || err.kind === 'rate') throw err;
      }
      return out;
    },
  };
}
