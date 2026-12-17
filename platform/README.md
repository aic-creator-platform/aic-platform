# AIC Creator Platform

The AIC Creator Platform: public pages, sign in and onboarding, the admin, brand and creator screens, and the
backend behind them (Postgres, sign-in and roles, Amazon Attribution, commissions and statements, reports, a
read-only brand API and signed webhooks). One Next.js (App Router) and TypeScript project. Hosting, accounts and every
setting are in docs/deploy.md.

## Quick start

From this folder, with Node 22+ and Docker:

```
npm install
docker compose up -d         # Postgres 16 on 127.0.0.1:54329 (aic_dev, plus aic_test for the unit tests)
                             # then put the settings in .env.local (docs/deploy.md, section 1)
npm run db:migrate           # create the tables, triggers and indexes
npm run db:seed              # a local world: brands, campaigns, creators, 90 days of figures (local databases only)
npm run dev                  # http://localhost:3000; seeded accounts sign in with the password in db/seed/index.ts
```

Amazon runs in mock mode on a local machine (no Amazon account needed); emails are written to `.outbox/`.

## Scripts

| Script                                    | What it does                                                                                  |
| ----------------------------------------- | --------------------------------------------------------------------------------------------- |
| `npm run typecheck`                       | `tsc --noEmit`                                                                                |
| `npm run lint`                            | ESLint (Next core-web-vitals and TypeScript rules)                                            |
| `npm run format` / `npm run format:check` | Prettier (`.prettierrc`: printWidth 120, single quotes, semicolons)                           |
| `npm run test:unit`                       | Vitest (tests/unit) against the aic_test database: money, Amazon, access, reports, API        |
| `npm run test:e2e`                        | Playwright Test (tests/e2e) against `npm run start` on a free port; run `npm run build` first |
| `npm run check`                           | typecheck, lint, format:check, unit tests, then build                                         |
| `npm run db:migrate`                      | apply db/migrations (uses `DIRECT_DATABASE_URL` when set)                                     |
| `npm run db:generate`                     | write a migration after a change in db/schema                                                 |
| `npm run db:seed`, `npm run db:reset`     | the local world; reset empties the local database (both refuse anything but localhost)        |

Packages: next, react, react-dom, better-auth (sessions and passwords), drizzle-orm and postgres (database), zod
(input checks). Dev tools: typescript, eslint, prettier, vitest, @playwright/test, drizzle-kit, tsx. Email (Resend),
Discord and Amazon are called with plain `fetch`, no SDKs.

## Folder structure

```
platform/
  app/
    layout.tsx             root: globals.css, font preloads, favicons, ToastProvider, and the head script (js and
                           is-loading flags, set before first paint so nothing flashes before hydration)
    globals.css            the one stylesheet, unchanged from the static build; tokens in the first :root block
    not-found.tsx          404, with the public header and footer
    (public)/              /, /request-access, /apply, /terms, /privacy; Home's sections in _components/
    (auth)/                /sign-in, /forgot-password, /reset-password; bare chrome
    (setup)/               /invite, /onboarding/brand, /onboarding/creator; bare chrome
    admin/, brand/, creator/
                           each role's layout (chrome, ChromeProvider, the brand's DateRangeProvider) and screens;
                           a screen's own client parts in its _components/ folder
  components/
    providers/             ToastProvider, ChromeProvider (panels, drawer, notifications, sync), DateRangeProvider
    chrome/                the role chromes, public header and footer, and their client parts (panels, search,
                           notifications, date range, drawer, current-page links, brand switcher, 390 menu)
    ui/                    Dialog and SideSheet, Dialogs, Form, Steps, Tabs, HashViews, Seg, LineChart, WindowBar,
                           MidTrunc, CopyButton, RetryButton, SavedSwitch, SaveButton, ToastButton, Reveal, Money, Icon
    table/                 QuietTable and DataTable, TableBox, Paged, RowSheets and their configs, cells, Views
    partials/              pieces several screens share: earnings tile, link rows and sheet, dialogs, CSV export,
                           API keys, social accounts, statements, campaign head
    media/Img.tsx          picture and srcset markup from the image manifest
  app/api/                 auth, amazon (connect, callback), cron/jobs (the job runner), v1 (the brand API)
  db/                      schema/ (Drizzle tables), migrations/ (SQL, with the money and audit triggers), seed/
  emails/                  WeeklyReport, MonthlyReport (shown in the Send a test dialog)
  lib/
    types.ts               one type per entity, plus the display shapes the screens render
    data/                  the query functions pages await: each checks who is asking, then reads the database
    server/                server-only: env, db, auth and viewer (access checks), crypto, jobs, email, Discord,
                           audit, invites, amazon/, money/, reports/, webhooks, api keys, rate limits
    actions/               the server actions every form calls (forms.ts), one module per area; fieldsOf and submit
    hooks/                 useUrl, useMedia, useFocus, useFormCheck, useCopyToClipboard, useScrollLock,
                           useViewSwap, useInView
    client/files.ts        the clipboard and file downloads
    auth.ts, routes.ts     each role's home and safe redirects; every route
    overview.ts            every brand overview figure for a view and a date range
    format.ts, tones.ts    money, counts, dates, labels; the 14-day bar's tones and day labels
    tables.ts, placements.ts, cx.ts
  docs/                    architecture.md (where state lives, the component map), before-launch.md, image-sources.md
  tests/unit/              Vitest: money engine, Amazon client and sync, triggers, access, reports, API, webhooks
  tests/e2e/               Playwright tests: every route, the brand overview, tables, sheets, dialogs, flows
```

## How a screen is put together

Pages are server components: a page awaits its data from `lib/data` and renders markup. Interaction lives in small
client components placed where it happens (a chart, a toggle, a table, a dialog's confirm), with server-rendered
markup passed in as children. Shared state sits in a few providers and in the URL. docs/architecture.md has the
details: where each kind of state lives, the component map, and the few places the app touches the DOM directly.

Internal links are plain anchors, so each screen loads in full as the static front end did (Home's load sequence,
hash views such as `#winter-glow`, query flags such as `?as=admin`). Moving to `next/link` is a later choice.

Metadata (title, description, robots, theme colour, Open Graph on public pages) uses the Next metadata API. There is
no `metadataBase` because the domain is not known yet; Home writes its og:image tags directly for the same reason.

## The backend

| Part                | Where                                     | How it works                                                                                                                                                                        |
| ------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who is asking       | `lib/server/viewer.ts`                    | every page calls `requireArea`, every data function and action `requireActor`, and brand data is checked again with `assertBrand`; nothing trusts an id sent by the browser         |
| Sign in             | `lib/server/auth.ts` (Better Auth)        | email and password (scrypt), database sessions, rate limits per IP and per email, Google and Discord for existing accounts when their keys are set; no open sign-up                 |
| Forms               | `lib/actions/*`, `lib/server/action.ts`   | each action checks its fields with Zod, does its write and its audit row in one transaction, and answers OK or a message the screen shows                                           |
| Money               | `lib/server/money/`, db/migrations        | statements per creator, brand and month in integer cents; rule precedence, approve, lock, pay, adjustments, carry-forward; database triggers keep locked and paid statements frozen |
| Amazon              | `lib/server/amazon/`                      | Login with Amazon, Attribution tags per creator and placement, a 30-day sync with restatements, CSV import as a fallback; `AMAZON_MODE=mock` locally                                |
| Jobs                | `lib/server/jobs.ts`, `app/api/cron/jobs` | a Postgres queue (emails, Discord, syncs, recomputes, reports, webhooks) run by the scheduler with the `CRON_SECRET` bearer token                                                   |
| Brand API, webhooks | `app/api/v1`, `lib/server/webhooks.ts`    | read-only REST with `aic_live_` keys (hashed, shown once); signed POSTs for brand, creator and statement events                                                                     |
| Secrets             | `lib/server/crypto.ts`                    | Amazon tokens, webhook URLs and secrets are sealed with AES-256-GCM (`ENCRYPTION_KEY`); tokens and API keys are stored only as hashes                                               |

Still stand-in until their accounts exist: the Instagram and Facebook figures on the Media screens and Accounts
(`lib/data/media.ts`, `journey.ts`; they need the Meta app), the Home page's example figures (fixed on purpose), and
Amazon itself until AIC's Attribution API access is approved (mock mode).

## To change X, edit Y

| To change                                                                                     | Edit                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colours, type sizes, spacing, radii, motion timings                                           | the first `:root` block of app/globals.css (keep design/tokens.css in step)                                                                                                             |
| Logo, wordmark                                                                                | public/brand/ (the mark images in components/chrome/*.tsx, the lockup in app/(public)/page.tsx and the emails); the wordmark face is `--f-wordmark`                                     |
| Light or navy ground for a part                                                               | its scope class, `u-onNavy` or `u-onLight`, on an ancestor                                                                                                                              |
| Public header or 390 menu                                                                     | components/chrome/PublicHeader.tsx                                                                                                                                                      |
| Footer                                                                                        | components/chrome/PublicFooter.tsx                                                                                                                                                      |
| Admin, brand or creator sidebar, top bar, tab bar                                             | components/chrome/AdminChrome.tsx, BrandChrome.tsx, CreatorChrome.tsx                                                                                                                   |
| Top bar search results                                                                        | `getSearchIndex` in lib/data/brand.ts; the suggestions shown before typing, `getAdminChrome` / `getBrandChrome` in lib/data/chrome.ts                                                   |
| Sidebar counts, workspace name, campaigns in the sidebar, notifications, the signed-in person | `getAdminChrome`, `getBrandChrome`, `getCreatorChrome`, `listNotifications` in lib/data/chrome.ts (passed in by each role's layout)                                                     |
| Any name, figure or date on a screen                                                          | the query function the page awaits at its top (lib/data); the page and its components only format and place it                                                                          |
| Icons                                                                                         | components/chrome/Sprite.tsx (`i-<name>` symbols), used through components/ui/Icon.tsx                                                                                                  |
| A screen's copy                                                                               | its page.tsx under app/                                                                                                                                                                 |
| A side sheet's labels                                                                         | components/partials/Sheet*.tsx (values come from the row)                                                                                                                               |
| A table's rows                                                                                | the query function it calls in lib/data                                                                                                                                                 |
| A table's columns or look                                                                     | the `cols` and other props where the page renders `QuietTable` (props documented in components/table/QuietTable.tsx; cells in cells.tsx)                                                |
| Brand overview figures, charts, top creators                                                  | `getBrandOverview` in lib/data/brand.ts (series in lib/data/standins.ts); every figure for a view and range is worked out in lib/overview.ts; the sections are in app/brand/_components |
| Creator earnings chart and tile                                                               | `getCreatorEarnings` and `getCreatorEarningsSummary` in lib/data/creator.ts                                                                                                             |
| A statement (creator, admin, Home)                                                            | `listCreatorStatementDocs` / `getStatementDoc` in lib/data/creator.ts, drawn by components/partials/Statement.tsx                                                                       |
| Home's example sale and the counter strip                                                     | `getHomeShowcase` in lib/data/public.ts (also the sign-in panel and the 390 menu); Home's sections are in app/(public)/_components                                                      |
| The weekly and monthly emails                                                                 | `getWeeklyReport`, `getMonthlyReport` in lib/data/brand.ts                                                                                                                              |
| The Home creator strip                                                                        | `listFeaturedCreators` (lib/data/source/creators.json)                                                                                                                                  |
| Page title and description                                                                    | the `metadata` export at the top of the page, or `generateMetadata` where the title names a record (creator, brand, statement)                                                          |
| Where sign in sends each role                                                                 | `HOME` in lib/auth.ts                                                                                                                                                                   |
| An interaction                                                                                | the client component that owns it: the screen's `_components/` folder, or the shared piece it uses (components/ui, components/table, components/chrome)                                 |
| A shared state (toast, panels, drawer, date range)                                            | components/providers                                                                                                                                                                    |
| A table's filters, selection or row sheet                                                     | components/table (TableBox, DataTable, RowSheets and sheets.ts)                                                                                                                         |
| A dialog                                                                                      | the screen's markup (`ModalDialog`), opened by `DialogOpen`; its confirm is `DialogConfirm` or `FormConfirm`                                                                            |
| A step flow (onboarding, invite, request access, apply, password)                             | the page's markup with components/ui/Steps.tsx                                                                                                                                          |
| Form error lines and checks                                                                   | the `rules` passed to `CheckedForm`, `StepForm` or `useFormCheck` (copy.md errors)                                                                                                      |

## Forms

Field names are unchanged from the static front end.

| Screen                            | Form                                 | Action                                                               | Field names                                                                                                                                         |
| --------------------------------- | ------------------------------------ | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| /request-access                   | Request access                       | requestAccess                                                        | name, work_email, company_name, you_are, amazon_marketplaces, brand_registry, creator_count, anything_else                                          |
| /apply                            | Creator application                  | applyAsCreator                                                       | full_name, email, platform, handle, followers (one set per account), placements, anything_else                                                      |
| /sign-in                          | Sign in                              | signIn                                                               | email, password                                                                                                                                     |
| /forgot-password, /reset-password | Password                             | requestPasswordReset, setNewPassword                                 | email / new_password, new_password_again                                                                                                            |
| /onboarding/brand                 | Brand setup                          | createBrandAccount, connectAmazonAds, saveAdvertiserProfile          | name, email, password, advertiser_profile, marketplace                                                                                              |
| /onboarding/creator               | Creator setup                        | createCreatorAccount, saveCreatorAccounts, saveCreatorPayout         | full_name, email, password, display_name, platform, handle, followers, payout_email, placements                                                     |
| /invite                           | Accept the invite                    | acceptInvite                                                         |                                                                                                                                                     |
| /creator/profile                  | Profile                              | saveProfile                                                          | name, email, platform, handle, followers, placements, payout_email                                                                                  |
| /brand/reports                    | Add a recipient                      | addReportRecipient                                                   | email                                                                                                                                               |
| /brand/settings                   | Disconnect, revoke a key             | disconnectAmazonAds, revokeApiKey                                    |                                                                                                                                                     |
| /admin/brands                     | Add a brand                          | addBrand                                                             | brand_name, marketplace, brand_user_name, brand_user_email                                                                                          |
| /admin/campaigns                  | Create a campaign, Invite creators   | createCampaign, inviteCreators                                       | brand, campaign_name, amazon_product, starts, ends / creators, rate_manychat, rate_facebook_bio_button, rate_link_in_bio, monthly_retainer, message |
| /admin/users, /admin/brands/[id]  | Invite a user                        | inviteUser                                                           |                                                                                                                                                     |
| /admin/statements/[id]            | Add an adjustment                    | addAdjustment                                                        | adjustment_type, amount, note                                                                                                                       |
| /admin/commissions                | A commission rule                    | saveCommissionRule                                                   |                                                                                                                                                     |
| /admin/settings                   | White-label, Subscriptions, API keys | saveWhiteLabel, saveSubscriptionEndpoint, createApiKey, revokeApiKey | the white-label fields, subscription_endpoint_url                                                                                                   |
| /admin/sync                       | Sync alerts                          | saveSyncAlerts                                                       |                                                                                                                                                     |

## Checks

`npm run check` and `npm run test:e2e` (after a build) are the gate. The unit tests need the local Postgres
(`docker compose up -d`); each run resets the test database first.

## Before launch

See docs/before-launch.md: the domain, legal text, contact details, the swap list of stand-ins, and the copy still needed. Photo credits are in docs/image-sources.md. The footer's Digital Heroes credit link points to digitalheroesstore.com; confirm the spelling.
