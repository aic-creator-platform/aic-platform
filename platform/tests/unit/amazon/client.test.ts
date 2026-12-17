/* The live Amazon client (lib/server/amazon/client.ts) against a stand-in fetch: regional hosts, headers, the token
   exchange and refresh, typed errors, retries that respect Retry-After, report paging, and that no token ever ends
   up in an error message. */
import { describe, expect, it } from 'vitest';
import {
  AmazonAuthError,
  AmazonError,
  AmazonNetworkError,
  AmazonRequestError,
  AmazonResponseError,
  AmazonRevokedError,
  AmazonServerError,
  AmazonThrottledError,
  AmazonTimeoutError,
  collectPerformanceReport,
  liveClient,
  normalizeGroupEntry,
  normalizeReportEntry,
  REPORT_METRICS,
  toCents,
  type ProfileCall,
  type GroupRow,
} from '@/lib/server/amazon/client';

interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: string;
  redirect?: RequestRedirect;
}

function harness(handler: (c: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const c: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : '',
      redirect: init?.redirect,
    };
    calls.push(c);
    return handler(c, calls.length);
  }) as typeof fetch;
  const client = liveClient({
    clientId: 'amzn1.application-oa2-client.test',
    clientSecret: 'super-secret-client-secret',
    fetch: fetchFn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { client, calls, sleeps };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const CALL: ProfileCall = {
  region: 'na',
  accessToken: 'Atza|access-token-value',
  brandId: 'b1',
  profileId: '3000000001',
};

describe('Login with Amazon', () => {
  it('builds the consent URL for each region', () => {
    const { client } = harness(() => json({}));
    const na = new URL(client.authorizeUrl('na', 'nonce-1', 'https://app.aicattribution.com/api/amazon/callback'));
    expect(na.origin + na.pathname).toBe('https://www.amazon.com/ap/oa');
    expect(Object.fromEntries(na.searchParams)).toEqual({
      client_id: 'amzn1.application-oa2-client.test',
      scope: 'advertising::campaign_management',
      response_type: 'code',
      redirect_uri: 'https://app.aicattribution.com/api/amazon/callback',
      state: 'nonce-1',
    });
    expect(client.authorizeUrl('eu', 's', 'https://x/cb')).toMatch(/^https:\/\/eu\.account\.amazon\.com\/ap\/oa\?/);
    expect(client.authorizeUrl('fe', 's', 'https://x/cb')).toMatch(/^https:\/\/apac\.account\.amazon\.com\/ap\/oa\?/);
  });

  it('exchanges a code at the region’s token endpoint, never following redirects', async () => {
    const { client, calls } = harness(() =>
      json({ access_token: 'Atza|new', refresh_token: 'Atzr|refresh', token_type: 'bearer', expires_in: 3600 }),
    );
    const t = await client.exchangeCode('eu', 'ANcode123', 'https://app.aicattribution.com/api/amazon/callback');
    expect(t).toEqual({ accessToken: 'Atza|new', refreshToken: 'Atzr|refresh', expiresIn: 3600 });
    expect(calls[0].url).toBe('https://api.amazon.co.uk/auth/o2/token');
    expect(calls[0].method).toBe('POST');
    expect(calls[0].redirect).toBe('error');
    expect(calls[0].headers.get('content-type')).toMatch(/application\/x-www-form-urlencoded/);
    expect(Object.fromEntries(new URLSearchParams(calls[0].body))).toEqual({
      grant_type: 'authorization_code',
      code: 'ANcode123',
      redirect_uri: 'https://app.aicattribution.com/api/amazon/callback',
      client_id: 'amzn1.application-oa2-client.test',
      client_secret: 'super-secret-client-secret',
    });
  });

  it('refreshes at the FE endpoint', async () => {
    const { client, calls } = harness(() => json({ access_token: 'Atza|again', expires_in: 3600 }));
    const t = await client.refreshAccessToken('fe', 'Atzr|refresh');
    expect(t).toEqual({ accessToken: 'Atza|again', refreshToken: null, expiresIn: 3600 });
    expect(calls[0].url).toBe('https://api.amazon.co.jp/auth/o2/token');
    expect(new URLSearchParams(calls[0].body).get('grant_type')).toBe('refresh_token');
  });

  it('types a refused refresh token as revoked, without the token in the message', async () => {
    const { client } = harness(() => json({ error: 'invalid_grant', error_description: 'expired Atzr|refresh' }, 400));
    const err = await client.refreshAccessToken('na', 'Atzr|refresh').catch((e) => e);
    expect(err).toBeInstanceOf(AmazonRevokedError);
    expect(err.retryable).toBe(false);
    expect(err.message).not.toContain('Atzr');
  });

  it('types a used code as a request error, and bad app credentials as auth', async () => {
    const used = harness(() => json({ error: 'invalid_grant' }, 400));
    await expect(used.client.exchangeCode('na', 'ANcode', 'https://x/cb')).rejects.toBeInstanceOf(AmazonRequestError);
    const creds = harness(() => json({ error: 'invalid_client' }, 401));
    const err = await creds.client.exchangeCode('na', 'ANcode', 'https://x/cb').catch((e) => e);
    expect(err).toBeInstanceOf(AmazonAuthError);
    expect(err.message).not.toContain('super-secret');
  });

  it('never sends a code twice after a network failure, but retries a refresh', async () => {
    const once = harness(() => {
      throw new TypeError('fetch failed');
    });
    await expect(once.client.exchangeCode('na', 'ANcode', 'https://x/cb')).rejects.toBeInstanceOf(AmazonNetworkError);
    expect(once.calls).toHaveLength(1);
    const again = harness((_c, n) => {
      if (n === 1) throw new TypeError('fetch failed');
      return json({ access_token: 'Atza|ok', expires_in: 60 });
    });
    expect((await again.client.refreshAccessToken('na', 'Atzr|r')).accessToken).toBe('Atza|ok');
    expect(again.calls).toHaveLength(2);
  });

  it('refuses an answer without an access token', async () => {
    const { client } = harness(() => json({ token_type: 'bearer' }));
    await expect(client.refreshAccessToken('na', 'Atzr|r')).rejects.toBeInstanceOf(AmazonResponseError);
  });
});

describe('Amazon Ads API', () => {
  it('lists profiles with the right headers, keeps 64-bit ids exact and sets Attribution profiles aside when there are others', async () => {
    const body =
      '[{"profileId":4398046511104123,"countryCode":"US","currencyCode":"USD","timezone":"America/Los_Angeles",' +
      '"accountInfo":{"marketplaceStringId":"ATVPDKIKX0DER","id":"A1","type":"seller","name":"Haverly Skin"}},' +
      '{"profileId":3000000009,"countryCode":"US","accountInfo":{"type":"seller","subType":"AMAZON_ATTRIBUTION","name":"Old"}},' +
      '{"profileId":3000000010,"countryCode":"US","accountInfo":{"type":"vendor","name":"Haverly Vendor"}}]';
    const { client, calls } = harness(() => new Response(body, { status: 200 }));
    const profiles = await client.listProfiles({ region: 'fe', accessToken: 'Atza|t', brandId: 'b1' });
    expect(profiles.map((p) => p.profileId)).toEqual(['4398046511104123', '3000000010']);
    expect(profiles[0]).toMatchObject({
      name: 'Haverly Skin',
      type: 'seller',
      countryCode: 'US',
      marketplaceId: 'ATVPDKIKX0DER',
    });
    expect(calls[0].url).toBe('https://advertising-api-fe.amazon.com/v2/profiles');
    expect(calls[0].headers.get('authorization')).toBe('Bearer Atza|t');
    expect(calls[0].headers.get('amazon-advertising-api-clientid')).toBe('amzn1.application-oa2-client.test');
    expect(calls[0].headers.get('amazon-advertising-api-scope')).toBeNull();
    expect(calls[0].redirect).toBe('error');
  });

  it('uses Attribution-subtype profiles only when the account has no other', async () => {
    const body =
      '[{"profileId":3000000009,"countryCode":"US","accountInfo":{"type":"seller","subType":"AMAZON_ATTRIBUTION","name":"Attribution"}},' +
      '{"profileId":3000000011,"countryCode":"US","accountInfo":{"type":"seller","subType":"KDP_AUTHOR","name":"Books"}}]';
    const { client } = harness(() => new Response(body, { status: 200 }));
    const profiles = await client.listProfiles({ region: 'na', accessToken: 'Atza|t', brandId: 'b1' });
    expect(profiles.map((p) => p.profileId)).toEqual(['3000000011']);
    const only =
      '[{"profileId":3000000009,"countryCode":"US","accountInfo":{"type":"seller","subType":"AMAZON_ATTRIBUTION","name":"Attribution"}}]';
    const { client: c2 } = harness(() => new Response(only, { status: 200 }));
    const fallback = await c2.listProfiles({ region: 'na', accessToken: 'Atza|t', brandId: 'b1' });
    expect(fallback.map((p) => p.profileId)).toEqual(['3000000009']);
  });

  it('sends the profile as the scope, and reads publishers and template tags', async () => {
    const { client, calls } = harness((c) =>
      c.url.includes('/publishers')
        ? json({
            publisher: [
              { id: '131', name: 'Instagram', macroEnabled: false },
              { id: 'bad id!', name: 'x' },
            ],
          })
        : json({ advertiserAttributionTagMap: { ENTITY1: { '131': '?maas=a&aa_campaignid={x}' } } }),
    );
    expect(await client.listPublishers(CALL)).toEqual([{ id: '131', name: 'Instagram', macroEnabled: false }]);
    expect(await client.getTemplateTags(CALL, ['131', '9'])).toEqual([
      { advertiserId: 'ENTITY1', publisherId: '131', tag: '?maas=a&aa_campaignid={x}' },
    ]);
    expect(calls[0].url).toBe('https://advertising-api.amazon.com/attribution/publishers');
    expect(calls[1].url).toBe(
      'https://advertising-api.amazon.com/attribution/tags/nonMacroTemplateTag?publisherIds=131&publisherIds=9',
    );
    for (const c of calls) expect(c.headers.get('amazon-advertising-api-scope')).toBe('3000000001');
  });

  it('asks for one advertiser’s template tag and keeps only its tags, and reads advertiser names', async () => {
    const { client, calls } = harness((c) =>
      c.url.includes('/advertisers')
        ? json({
            advertisers: [{ advertiserId: 'ENTITY1', advertiserName: 'Haverly Skin' }, { advertiserName: 'no id' }],
          })
        : json({ advertiserAttributionTagMap: { ENTITY1: { '131': 'tag-1' }, ENTITY2: { '131': 'tag-2' } } }),
    );
    expect(await client.getTemplateTags(CALL, ['131'], ['ENTITY1'])).toEqual([
      { advertiserId: 'ENTITY1', publisherId: '131', tag: 'tag-1' },
    ]);
    expect(calls[0].url).toBe(
      'https://advertising-api.amazon.com/attribution/tags/nonMacroTemplateTag?publisherIds=131&advertiserIds=ENTITY1',
    );
    expect(await client.listAdvertiserNames(CALL)).toEqual([{ advertiserId: 'ENTITY1', name: 'Haverly Skin' }]);
    expect(calls[1].url).toBe('https://advertising-api.amazon.com/attribution/advertisers');
    expect(calls[1].headers.get('amazon-advertising-api-scope')).toBe('3000000001');
  });

  it('filters the report to the advertisers given', async () => {
    const { client, calls } = harness(() => json({ reports: [] }));
    await collectPerformanceReport(
      client,
      CALL,
      { startDate: '2026-12-01', endDate: '2026-12-02' },
      { advertiserIds: ['A1', 'A2'] },
    );
    expect(JSON.parse(calls[0].body).advertiserIds).toBe('A1,A2');
    await collectPerformanceReport(client, CALL, { startDate: '2026-12-01', endDate: '2026-12-02' });
    expect(JSON.parse(calls[1].body)).not.toHaveProperty('advertiserIds');
  });

  it('reads the template tag map in Amazon’s example shape too', async () => {
    const { client } = harness(() => json({ ENTITY2: { '5': 'tag5' } }));
    expect(await client.getTemplateTags(CALL, ['5'])).toEqual([
      { advertiserId: 'ENTITY2', publisherId: '5', tag: 'tag5' },
    ]);
  });

  it('pages through the report with cursorId', async () => {
    const entry = (d: string, n: number) => ({
      date: d,
      campaignId: 'c1',
      adGroupId: 'g' + n,
      creativeId: 'mc',
      publisher: 'Instagram',
      'Click-throughs': 12,
      attributedPurchases14d: 1,
      unitsSold14d: 2,
      attributedSales14d: 59.98,
      totalAttributedSales14d: '71.5',
    });
    const { client, calls } = harness((c, n) => {
      const body = JSON.parse(c.body);
      if (n === 1) expect(body.cursorId).toBe('');
      if (n === 2) expect(body.cursorId).toBe('page-2');
      if (n === 3) expect(body.cursorId).toBe('page-3');
      return json(
        n === 1
          ? { reports: [entry('20261201', 1), entry('20261202', 2)], cursorId: 'page-2', size: 2 }
          : n === 2
            ? { reports: [entry('20261203', 3)], cursorId: 'page-3', size: 1 }
            : { reports: [entry('2026-12-04', 4)], size: 1 },
      );
    });
    const rows = await collectPerformanceReport(client, CALL, { startDate: '2026-11-07', endDate: '2026-12-06' });
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      date: '2026-12-01',
      campaignId: 'c1',
      adGroupId: 'g1',
      creativeId: 'mc',
      clicks: 12,
    });
    expect(rows[0].salesCents).toBe(5998);
    expect(rows[0].totalSalesCents).toBe(7150);
    expect(rows[3].date).toBe('2026-12-04');
    const first = JSON.parse(calls[0].body);
    expect(first).toMatchObject({
      reportType: 'PERFORMANCE',
      groupBy: 'CREATIVE',
      startDate: '20261107',
      endDate: '20261206',
      count: 5000,
    });
    expect(first.metrics.split(',')).toContain('attributedTotalPurchases14d');
    expect(calls[0].url).toBe('https://advertising-api.amazon.com/attribution/report');
    expect(calls[0].headers.get('content-type')).toBe('application/json');
  });

  it('asks for the campaign and ad group totals with the same metrics, and reads ids or names', async () => {
    const { client, calls } = harness(() =>
      json({
        reports: [
          { date: '20261201', campaignId: 'c1', adGroupId: 'g1', 'Click-throughs': 7, attributedTotalSales14d: 0 },
          { date: '20261202', campaignName: 'c1', adGroupName: 'g1', 'Click-throughs': '3' },
          // can't be placed at the ADGROUP level: no ad group
          { date: '20261202', campaignId: 'c1', 'Click-throughs': 5 },
        ],
      }),
    );
    const rows: GroupRow[] = [];
    const total = await client.streamGroupReport(
      CALL,
      { startDate: '2026-12-01', endDate: '2026-12-02' },
      { advertiserIds: ['a1'] },
      'ADGROUP',
      (r) => rows.push(...r),
    );
    expect(total).toBe(2);
    expect(rows.map((r) => [r.level, r.date, r.campaignId, r.adGroupId, r.clicks])).toEqual([
      ['ADGROUP', '2026-12-01', 'c1', 'g1', 7],
      ['ADGROUP', '2026-12-02', 'c1', 'g1', 3],
    ]);
    const body = JSON.parse(calls[0].body);
    expect(body).toMatchObject({ reportType: 'PERFORMANCE', groupBy: 'ADGROUP', advertiserIds: 'a1' });
    expect(body.metrics).toBe(REPORT_METRICS.join(','));

    expect(normalizeGroupEntry({ date: '20261201', campaignId: 'c1', adGroupId: 'g1' }, 'CAMPAIGN')).toMatchObject({
      level: 'CAMPAIGN',
      campaignId: 'c1',
      adGroupId: null,
    });
    expect(normalizeGroupEntry({ date: '20261201' }, 'CAMPAIGN')).toBeNull();
  });

  it('asks one day at a time when Amazon sums the range (rows without dates)', async () => {
    const { client, calls } = harness((c) => {
      const body = JSON.parse(c.body);
      const summed = body.startDate !== body.endDate;
      return json({
        reports: [{ campaignId: 'c', adGroupId: 'g', creativeId: 'mc', 'Click-throughs': summed ? 30 : 10 }],
      });
    });
    const rows = await collectPerformanceReport(client, CALL, { startDate: '2026-12-01', endDate: '2026-12-03' });
    expect(rows.map((r) => [r.date, r.clicks])).toEqual([
      ['2026-12-01', 10],
      ['2026-12-02', 10],
      ['2026-12-03', 10],
    ]);
    expect(calls).toHaveLength(4);
  });

  it('hands each page over as it arrives', async () => {
    const page = (n: number, cursorId?: string) =>
      json({
        reports: [{ date: '20261201', campaignId: 'c', adGroupId: 'g' + n, creativeId: 'mc', 'Click-throughs': n }],
        cursorId,
      });
    const { client } = harness((_c, n) => (n === 1 ? page(1, 'p2') : n === 2 ? page(2, 'p3') : page(3)));
    const pages: number[][] = [];
    const total = await client.streamPerformanceReport(
      CALL,
      { startDate: '2026-12-01', endDate: '2026-12-02' },
      undefined,
      (rows) => pages.push(rows.map((r) => r.clicks)),
    );
    expect(total).toBe(3);
    expect(pages).toEqual([[1], [2], [3]]);
  });

  it('refuses dateless rows that turn up after dated ones', async () => {
    const { client } = harness((_c, n) =>
      json(
        n === 1
          ? { reports: [{ date: '20261201', campaignId: 'c', adGroupId: 'g', creativeId: 'mc' }], cursorId: 'p2' }
          : { reports: [{ campaignId: 'c', adGroupId: 'g', creativeId: 'mc' }] },
      ),
    );
    await expect(
      collectPerformanceReport(client, CALL, { startDate: '2026-12-01', endDate: '2026-12-02' }),
    ).rejects.toBeInstanceOf(AmazonResponseError);
  });

  it('gives up on a report that runs past its deadline, as a retryable error', async () => {
    let clock = 0;
    const client = liveClient({
      clientId: 'id',
      clientSecret: 'secret',
      reportDeadlineMs: 1000,
      now: () => clock,
      fetch: (async () => {
        clock += 600;
        return json({
          reports: [{ date: '20261201', campaignId: 'c', adGroupId: 'g', creativeId: 'mc' }],
          cursorId: 'p' + clock,
        });
      }) as typeof fetch,
    });
    const seen: number[] = [];
    const err = await client
      .streamPerformanceReport(CALL, { startDate: '2026-12-01', endDate: '2026-12-02' }, undefined, (r) =>
        seen.push(r.length),
      )
      .catch((e) => e);
    expect(err).toBeInstanceOf(AmazonTimeoutError);
    expect(err.retryable).toBe(true);
    expect(err.message).toBe('Amazon took too long to send the performance report.');
    expect(seen).toEqual([1, 1]);
  });

  it('never sleeps past the deadline waiting on Retry-After', async () => {
    let clock = 0;
    const sleeps: number[] = [];
    const client = liveClient({
      clientId: 'id',
      clientSecret: 'secret',
      reportDeadlineMs: 5000,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      fetch: (async () => json({ code: '429' }, 429, { 'Retry-After': '20' })) as typeof fetch,
    });
    await expect(
      collectPerformanceReport(client, CALL, { startDate: '2026-12-01', endDate: '2026-12-01' }),
    ).rejects.toBeInstanceOf(AmazonTimeoutError);
    expect(sleeps).toEqual([]);
  });

  it('stops on a cursor Amazon already gave', async () => {
    const { client } = harness(() =>
      json({ reports: [{ date: '20261201', campaignId: 'c', adGroupId: 'g', creativeId: 'x' }], cursorId: 'same' }),
    );
    await expect(
      collectPerformanceReport(client, CALL, { startDate: '2026-12-01', endDate: '2026-12-01' }),
    ).rejects.toBeInstanceOf(AmazonResponseError);
  });

  it('waits as long as Retry-After asks on 429, then carries on', async () => {
    const { client, sleeps } = harness((_c, n) =>
      n === 1 ? json({ code: '429' }, 429, { 'Retry-After': '2' }) : json({ publisher: [] }),
    );
    expect(await client.listPublishers(CALL)).toEqual([]);
    expect(sleeps).toEqual([2000]);
  });

  it('gives up at once when Amazon asks for a long wait, so the job queue retries later', async () => {
    const { client, calls } = harness(() => json({ code: '429' }, 429, { 'Retry-After': '120' }));
    const err = await client.listPublishers(CALL).catch((e) => e);
    expect(err).toBeInstanceOf(AmazonThrottledError);
    expect(err.retryAfterSec).toBe(120);
    expect(err.retryable).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('retries 5xx with backoff, then reports a server error', async () => {
    const { client, calls, sleeps } = harness(() => new Response('oops', { status: 503 }));
    const err = await client.listPublishers(CALL).catch((e) => e);
    expect(err).toBeInstanceOf(AmazonServerError);
    expect(err.status).toBe(503);
    expect(calls).toHaveLength(4);
    expect(sleeps).toHaveLength(3);
    expect(sleeps[1]).toBeGreaterThan(sleeps[0] - 250);
  });

  it('types 401 and 403 as auth errors and other 4xx as request errors, without echoing tokens', async () => {
    const unauthorized = harness(() => json({ code: '401', details: 'Not authorized' }, 401));
    const e1 = await unauthorized.client.listPublishers(CALL).catch((e) => e);
    expect(e1).toBeInstanceOf(AmazonAuthError);
    expect(e1.status).toBe(401);
    const bad = harness(() => json({ code: '400', details: 'Invalid date range\nAtza|access-token-value' }, 400));
    const e2 = await collectPerformanceReport(bad.client, CALL, {
      startDate: '2026-12-01',
      endDate: '2026-12-01',
    }).catch((e) => e);
    expect(e2).toBeInstanceOf(AmazonRequestError);
    // Amazon's own words stay out of the stored message, and go to the log cleaned
    expect(e2.message).toBe('Amazon refused the request for the performance report (HTTP 400).');
    expect(e2.detail).toMatch(/^Invalid date range/);
    expect(e2.detail).not.toContain('Atza');
    expect(e2.logLine()).toContain('Invalid date range');
    expect(e2).toBeInstanceOf(AmazonError);
  });

  it('times out a request that hangs', async () => {
    const client = liveClient({
      clientId: 'id',
      clientSecret: 'secret',
      timeoutMs: 50,
      maxAttempts: 1,
      fetch: ((_u: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError')));
        })) as typeof fetch,
    });
    await expect(client.listPublishers(CALL)).rejects.toBeInstanceOf(AmazonNetworkError);
  });

  it('refuses to start without app credentials', () => {
    expect(() => liveClient({ clientId: '', clientSecret: '' })).toThrow(/AMAZON_CLIENT_ID/);
  });
});

describe('report values', () => {
  it('turns money into cents without drift, with one half-up rule for numbers and strings', () => {
    expect(toCents(19.99)).toBe(1999);
    expect(toCents('0.1')).toBe(10);
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(toCents(1.005)).toBe(101);
    expect(toCents('1.005')).toBe(101);
    expect(toCents(1.004)).toBe(100);
    expect(toCents(-0.005)).toBe(-1);
    expect(toCents('-0.005')).toBe(-1);
    expect(toCents(-0.004)).toBe(0);
    expect(Object.is(toCents('-0.001'), 0)).toBe(true);
    expect(toCents('1234.005')).toBe(123401);
    expect(toCents('12')).toBe(1200);
    expect(toCents('-3.50')).toBe(-350);
    expect(toCents('abc')).toBe(0);
    expect(toCents(null)).toBe(0);
  });
  it('skips entries it can’t place', () => {
    expect(normalizeReportEntry({ date: '20261301', campaignId: 'c', adGroupId: 'g', creativeId: 'x' })).toBeNull();
    expect(normalizeReportEntry({ date: '20261201', campaignId: 'c', creativeId: 'x' })).toBeNull();
    expect(normalizeReportEntry({ date: '20261201', campaignId: 'c', adgroupId: 'g', creativeid: 'x' })).toMatchObject({
      adGroupId: 'g',
      creativeId: 'x',
    });
  });
});
