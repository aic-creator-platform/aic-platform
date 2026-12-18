/* AIC Creator Platform: how to use the brand API (v1), for the people who make keys: brand teams (Settings, API
   keys) and AIC admins, who also get the subscription hook's events and how to check their signature. The code
   is in app/api/v1 and lib/server/webhooks.ts. Server-rendered, no data. */
import type { ReactNode } from 'react';

type Param = [name: string, text: string];

function Code({ children }: { children: string }) {
  return (
    <pre className="m-apiDoc__code" tabIndex={0}>
      <code>{children}</code>
    </pre>
  );
}

function Params({ label, rows }: { label: string; rows: Param[] }) {
  return (
    <div className="m-table__scroll m-apiDoc__table" role="region" aria-label={label} tabIndex={0}>
      <table className="m-table__t">
        <thead>
          <tr>
            <th scope="col">Parameter</th>
            <th scope="col">What it does</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, text]) => (
            <tr key={name}>
              <td>
                <code>{name}</code>
              </td>
              <td className="m-apiDoc__wrap">{text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="m-card m-apiDoc__section" id={id} aria-labelledby={id + '-title'}>
      <h2 className="m-card__title" id={id + '-title'}>
        {title}
      </h2>
      <div className="m-apiDoc__body">{children}</div>
    </section>
  );
}

const PAGING: Param[] = [
  ['limit', 'How many rows a page holds: 1 to 200, 50 when left out.'],
  ['cursor', 'The nextCursor from the page before. Leave it out for the first page.'],
];

const ENDPOINTS: { id: string; path: string; text: string; params: Param[]; example: string }[] = [
  {
    id: 'campaigns',
    path: 'GET /api/v1/campaigns',
    text: "Your brand's campaigns.",
    params: [['status', 'draft, active or archived. Leave it out for every campaign.'], ...PAGING],
    example: `{
  "data": [{
    "id": "8f0c2c3e-…",
    "slug": "winter-glow",
    "name": "Winter Glow",
    "status": "active",
    "product": { "name": "Glow Serum", "asin": "B0C1234567", "url": "https://www.amazon.com/dp/B0C1234567", "line": null },
    "startsOn": "2026-11-01",
    "endsOn": null,
    "createdAt": "2026-10-28T14:03:11.123456Z"
  }],
  "nextCursor": null
}`,
  },
  {
    id: 'creators',
    path: 'GET /api/v1/creators',
    text: "The creators on your brand's campaigns. No emails or payout details.",
    params: [['campaign_id', 'Only the creators on this campaign.'], ...PAGING],
    example: `{
  "data": [{
    "id": "2b7d1a90-…",
    "slug": "imani-brooks",
    "name": "Imani Brooks",
    "handle": "@imanimakes",
    "status": "active",
    "placements": ["link-in-bio", "manychat"],
    "campaigns": [{ "campaignId": "8f0c2c3e-…", "status": "active", "joinedAt": "2026-11-02T10:00:00+00:00" }],
    "createdAt": "2026-11-02T09:58:40.000000Z"
  }],
  "nextCursor": null
}`,
  },
  {
    id: 'links',
    path: 'GET /api/v1/links',
    text: "Your brand's tracking links, one per creator, placement and campaign.",
    params: [
      ['campaign_id', 'Only this campaign’s links.'],
      ['creator_id', 'Only this creator’s links.'],
      ['active', 'true for links in use, false for links that were ended.'],
      ...PAGING,
    ],
    example: `{
  "data": [{
    "id": "c41e77d2-…",
    "campaignId": "8f0c2c3e-…",
    "creatorId": "2b7d1a90-…",
    "placement": "manychat",
    "url": "https://www.amazon.com/dp/B0C1234567?aa_campaignid=…",
    "source": "api",
    "endedAt": null,
    "active": true,
    "createdAt": "2026-11-02T10:01:12.000000Z"
  }],
  "nextCursor": null
}`,
  },
  {
    id: 'metrics',
    path: 'GET /api/v1/metrics',
    text: 'The daily Amazon figures for your links, added up by day, creator, placement or campaign.',
    params: [
      [
        'from, to',
        'The first and last day, as YYYY-MM-DD, both included, at most 400 days apart. The 30 days to yesterday when left out.',
      ],
      ['group', 'day (when left out), creator, placement or campaign.'],
      ['campaign_id', 'Only this campaign.'],
      ['creator_id', 'Only this creator.'],
      ['placement', 'manychat, manychat-growth, link-in-bio or facebook-bio-button.'],
      ['limit', 'How many rows a page holds: 1 to 500, 100 when left out.'],
      ['cursor', 'The nextCursor from the page before.'],
    ],
    example: `{
  "data": [{
    "day": "2026-11-10",
    "clicks": 20,
    "detailPageViews": 0,
    "addToCarts": 0,
    "purchases": 1,
    "unitsSold": 1,
    "salesCents": 10000,
    "finalSalesCents": 10000,
    "settlingSalesCents": 0,
    "totalSalesCents": 10100
  }],
  "nextCursor": null,
  "meta": { "from": "2026-11-01", "to": "2026-11-30", "group": "day", "currency": "USD", "finalThrough": "2026-11-22" }
}`,
  },
];

const ERRORS: [string, string, string][] = [
  ['400', 'invalid_request', 'A query parameter is wrong. The message starts with its name.'],
  ['401', 'unauthorized', 'No key, or the key is unknown or revoked.'],
  ['403', 'forbidden', 'The key’s brand is archived.'],
  ['429', 'rate_limited', 'Over the limit. Wait the seconds in Retry-After.'],
  ['500', 'internal_error', 'Something went wrong on AIC’s side. Try again shortly.'],
];

const EVENTS: [string, string][] = [
  ['brand.created', 'A brand was added to AIC.'],
  ['brand.archived', 'A brand was archived.'],
  ['creator.activated', 'A creator finished onboarding and is live.'],
  ['statement.locked', 'A month’s statements were locked for payment.'],
  ['statement.paid', 'A month’s statements were marked paid.'],
  ['endpoint.test', 'Sent by Send a test event in Settings. Nothing changed.'],
];

const VERIFY = `import { createHmac, timingSafeEqual } from 'node:crypto';

// rawBody: the request body exactly as received, before any JSON parsing
export function fromAic(rawBody, headers, secret) {
  const timestamp = headers['x-aic-timestamp'];
  const signature = headers['x-aic-signature'] ?? '';
  // refuse anything older or newer than 5 minutes, so a copied event can't be replayed later
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = 'v1=' + createHmac('sha256', secret).update(timestamp + '.' + rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}`;

export function ApiDocs({ baseUrl, keysHref, events }: { baseUrl: string; keysHref: string; events: boolean }) {
  return (
    <div className="m-apiDoc">
      <nav className="m-apiDoc__toc" aria-label="On this page">
        <a className="a-link" href="#auth">
          Keys
        </a>
        <a className="a-link" href="#limits">
          Limits and errors
        </a>
        <a className="a-link" href="#paging">
          Paging, money and dates
        </a>
        {ENDPOINTS.map((e) => (
          <a className="a-link" href={'#' + e.id} key={e.id}>
            {e.path.replace('GET /api/v1/', '')}
          </a>
        ))}
        {events && (
          <a className="a-link" href="#events">
            Events
          </a>
        )}
      </nav>

      <Section id="auth" title="Keys">
        <p>
          The API is read-only and made for your own servers. Every request sends one of your brand&apos;s API keys.
          Make keys in{' '}
          <a className="a-link" href={keysHref}>
            Settings, API keys
          </a>
          . A key is shown once, when it&apos;s made, so copy it then. A lost key can&apos;t be recovered: revoke it and
          make a new one.
        </p>
        <Code>{`curl ${baseUrl}/api/v1/campaigns \\
  -H "Authorization: Bearer aic_live_…"`}</Code>
        <p>
          A key belongs to one brand and only ever answers with that brand&apos;s campaigns, creators, links and
          figures. Keep keys on a server: the API doesn&apos;t answer browsers on other sites.
        </p>
      </Section>

      <Section id="limits" title="Limits and errors">
        <p>
          Each key can make 120 requests a minute. After that the API answers 429 with a Retry-After header. Every
          answer is JSON and is never cached.
        </p>
        <Code>{`{ "error": { "code": "invalid_request", "message": "to: the range can cover at most 400 days" } }`}</Code>
        <div className="m-table__scroll m-apiDoc__table" role="region" aria-label="Errors" tabIndex={0}>
          <table className="m-table__t">
            <thead>
              <tr>
                <th scope="col">Status</th>
                <th scope="col">code</th>
                <th scope="col">When</th>
              </tr>
            </thead>
            <tbody>
              {ERRORS.map(([status, code, when]) => (
                <tr key={code}>
                  <td>{status}</td>
                  <td>
                    <code>{code}</code>
                  </td>
                  <td className="m-apiDoc__wrap">{when}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>The codes stay the same; the messages may be reworded.</p>
      </Section>

      <Section id="paging" title="Paging, money and dates">
        <p>
          Lists come a page at a time, oldest first: {'{ "data": [...], "nextCursor": "..." }'}. Send nextCursor back as
          cursor for the next page, until it is null. Rows added while you page show up at the end, so no page skips or
          repeats a row.
        </p>
        <p>
          Amounts are whole cents: salesCents 12345 is $123.45, in the currency meta.currency names. Days are
          YYYY-MM-DD. Amazon credits a sale to a click for 14 days, so a day&apos;s sales are final once that window has
          closed. meta.finalThrough is the last final day; sales after it are still settling and can change.
        </p>
      </Section>

      {ENDPOINTS.map((e) => (
        <Section id={e.id} title={e.path} key={e.id}>
          <p>{e.text}</p>
          <Params label={e.path + ' parameters'} rows={e.params} />
          <Code>{e.example}</Code>
          {e.id === 'metrics' && (
            <p>
              Each row is keyed by its group: day, placement, creatorId with creatorName, or campaignId with
              campaignName. salesCents is the linked product&apos;s sales; totalSalesCents adds the brand&apos;s other
              products bought in the same visit. Amazon shows a link&apos;s own figures once it has 10 clicks; until
              then they are counted in a row whose placement (or creatorId) is null, so the rows always add up to your
              dashboard&apos;s totals.
            </p>
          )}
        </Section>
      ))}

      {events && (
        <Section id="events" title="Subscription events">
          <p>
            When an endpoint is saved in Settings, Subscriptions, AIC sends each event below to it as a POST. Answer any
            2xx within 10 seconds. Anything else, a timeout or a redirect is tried again later, up to 8 times, waiting
            longer each time. The same event keeps the same id on every try, so skip ids you&apos;ve already handled.
          </p>
          <div className="m-table__scroll m-apiDoc__table" role="region" aria-label="Events" tabIndex={0}>
            <table className="m-table__t">
              <thead>
                <tr>
                  <th scope="col">Event</th>
                  <th scope="col">Sent when</th>
                </tr>
              </thead>
              <tbody>
                {EVENTS.map(([type, when]) => (
                  <tr key={type}>
                    <td>
                      <code>{type}</code>
                    </td>
                    <td className="m-apiDoc__wrap">{when}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Code>{`POST <your endpoint>
Content-Type: application/json
X-AIC-Event: brand.created
X-AIC-Event-Id: evt_…
X-AIC-Timestamp: 1765094400
X-AIC-Signature: v1=5f2c…

{ "id": "evt_…", "type": "brand.created", "createdAt": "2026-12-07T08:00:00.000Z", "data": { … } }`}</Code>
          <p>
            Check every event before you trust it. X-AIC-Signature is an HMAC-SHA256, in hex, of the timestamp, a dot
            and the raw body, under the signing secret shown in Settings, Subscriptions. Compare in constant time and
            refuse timestamps more than 5 minutes from now. In Node:
          </p>
          <Code>{VERIFY}</Code>
          <p>
            Rotating the secret in Settings takes effect at once, for events still waiting to go out too, so update your
            billing system straight after.
          </p>
        </Section>
      )}
    </div>
  );
}
