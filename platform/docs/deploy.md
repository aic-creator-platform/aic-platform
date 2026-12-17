# Deploying the AIC Creator Platform

The app is one Next.js project: public pages, dashboards and the backend (server actions, /api routes, the job
runner). It runs on Cloudflare Workers with Supabase (Postgres). Every account belongs to AIC.

Only the live Worker may run against the live database. Any other copy of the app given the live `DATABASE_URL`
(an old staging site, a local server) runs its scheduler's jobs (Amazon syncs, statements, emails) with its own
code, and those jobs never reach the live Worker. A staging site needs its own database.

## 1. Settings (environment variables)

Set these in the host's environment settings, never in a file in the repo. `lib/server/env.ts` checks them at
start-up and stops with a message naming anything missing or wrong.

| Name                                                        | Where      | What                                                                                            |
| ----------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------- |
| `APP_URL`                                                   | all        | The app's address, no trailing slash: `https://app.aicattribution.com`                          |
| `DATABASE_URL`                                              | all        | Supabase **transaction pooler** URL (port 6543) for the app                                     |
| `DIRECT_DATABASE_URL`                                       | all        | Supabase **direct** URL (port 5432), for migrations                                             |
| `BETTER_AUTH_SECRET`                                        | all        | 32+ random characters; signs sessions                                                           |
| `ENCRYPTION_KEY`                                            | all        | 32 random bytes, base64; encrypts Amazon tokens, webhook URLs and other secrets in the database |
| `ENCRYPTION_KEY_PREVIOUS`                                   | rotation   | The key before a rotation, so older values stay readable until re-sealed                        |
| `CRON_SECRET`                                               | all        | The scheduler's bearer token for `/api/cron/jobs`                                               |
| `CLIENT_IP_HEADER`                                          | production | `cf-connecting-ip` (Cloudflare). Never `x-forwarded-for`                                        |
| `EMAIL_TRANSPORT`                                           | production | `resend`                                                                                        |
| `RESEND_API_KEY`, `EMAIL_FROM`                              | production | Resend key; sender such as `AIC Creator Platform <no-reply@aicattribution.com>`                 |
| `AMAZON_MODE`                                               | production | `live` (`mock` with `AMAZON_ALLOW_MOCK=true` only on a copy with its own database)              |
| `AMAZON_CLIENT_ID`, `AMAZON_CLIENT_SECRET`                  | live       | The "AIC Attribution" Login with Amazon security profile                                        |
| `GOOGLE_CLIENT_ID`/`_SECRET`, `DISCORD_CLIENT_ID`/`_SECRET` | optional   | Turn on "Continue with Google/Discord" for existing accounts                                    |

Generate secrets: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` (use `base64`
instead of `base64url` for `ENCRYPTION_KEY`).

## 2. Database (Supabase)

1. Create the project in AIC's Supabase organisation (Postgres 15 or 17; the app is tested on 16).
2. Create a role for the app that can read and write rows but doesn't own the tables, so it can't switch off the
   money and audit triggers:
   ```sql
   create role aic_app login password '<strong password>';
   grant usage on schema public to aic_app;
   grant select, insert, update, delete on all tables in schema public to aic_app;
   grant usage, select on all sequences in schema public to aic_app;
   alter default privileges in schema public grant select, insert, update, delete on tables to aic_app;
   alter default privileges in schema public grant usage, select on sequences to aic_app;
   ```
   Migrations run as the owner (`DIRECT_DATABASE_URL` with the `postgres` user); the app runs as `aic_app`
   (`DATABASE_URL` through the transaction pooler).
3. Apply migrations from a machine with the repo: `DIRECT_DATABASE_URL=... npm run db:migrate`.
4. Don't run `npm run db:seed` there (it refuses anything but a local database). Create the first admin with an
   invite from a local admin, or insert one by hand and send them a password reset.
5. Backups: Supabase Pro takes daily backups; turn on point-in-time recovery once live data flows.

## 3. Live on Cloudflare Workers

1. Build with the OpenNext adapter for Cloudflare (`@opennextjs/cloudflare`), `nodejs_compat` on.
2. Database through Hyperdrive pointing at Supabase's direct connection. The database client must be created per
   request on Workers (a pool can't be shared across requests): switch `lib/server/db.ts` to a per-request client
   with React `cache()` when moving.
3. `proxy.ts` doesn't run on Workers; the pages and data functions guard themselves, so nothing is lost.
4. A Cron Trigger every 5 minutes that calls `/api/cron/jobs` with the bearer secret (or calls the job runner
   directly from the Worker's scheduled handler).
5. `CLIENT_IP_HEADER=cf-connecting-ip`, `AMAZON_MODE=live`.
6. Add a script-src content security policy with the head script's hash at this point (next.config.ts).

## 4. Outside accounts and URLs

- Amazon security profile: Allowed Origins `https://app.aicattribution.com` (the old staging origin,
  `https://staging.aicattribution.com`, can go); Allowed Return URLs `<APP_URL>/api/amazon/callback`.
- Resend: verify `aicattribution.com` (SPF, DKIM and DMARC records in Cloudflare DNS).
- Google and Discord sign-in: callbacks `<APP_URL>/api/auth/callback/google` and `/discord`.
- Discord notifications: the admin pastes the channel webhook URL in Settings > Discord.

## 5. After each deploy

- `npm run db:migrate` against the direct URL before or with the release.
- Check `/api/cron/jobs` returns 404 without the secret, and the scheduler log shows 204s.
- Sign in as an admin; Settings > Discord > Send a test message; Sync monitoring shows the last runs.
