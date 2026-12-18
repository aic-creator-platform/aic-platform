/* AIC Creator Platform: sign-in (Better Auth).
   - Email and password only for now; Google and Discord join in slice 10 for people who already have an account.
   - Nobody signs themselves up (disableSignUp): accounts come from invites, approved applications and the seed.
   - Sessions live in the database (revocable), in an httpOnly, Secure (on https), SameSite=Lax cookie. No cookie
     cache, so signing someone out or turning their account off takes effect on their next request.
   - Rate limits are stored in the database (shared by every server instance), with tight limits on sign-in and
     password reset. The client IP comes only from the header the host sets (CLIENT_IP_HEADER).
   - Passwords: scrypt (Better Auth's default), 10 to 128 characters. A reset revokes every session.
   - A deactivated user can't start a session.
   - Reset tokens are stored hashed (a database reader can't use a pending link).
   - The app calls Better Auth from the server (lib/actions/auth.ts, viewer.ts, the sign-out route), where our own
     rate limits run. Its HTTP endpoints are switched off except the reset link (GET /reset-password/:token), so
     nobody can go around those limits or the profile form's rules through /api/auth/*. Google and Discord
     callbacks come back in slice 10.
   Built on first use (getAuth), so importing this module never needs the server settings (the build doesn't). */
import 'server-only';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { nextCookies } from 'better-auth/next-js';
import { eq } from 'drizzle-orm';
import { accounts, rateLimits, sessions, users, verifications } from '@/db/schema';
import { db, workerRequest } from './db';
import { resetPasswordEmail } from './email';
import { safeErrorMessage } from './safe-error';
import { env } from './env';
import { enqueue, kick } from './jobs';
import { sealPayload } from './payload';

/** which sign-in providers are set up (their keys are in the environment) */
export function socialProviders(): ('google' | 'discord')[] {
  const e = env();
  return [
    ...(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET ? (['google'] as const) : []),
    ...(e.DISCORD_CLIENT_ID && e.DISCORD_CLIENT_SECRET ? (['discord'] as const) : []),
  ];
}

function build() {
  const e = env();
  const secure = e.APP_URL.startsWith('https://');
  const social = socialProviders();
  return betterAuth({
    appName: 'AIC Creator Platform',
    baseURL: e.APP_URL,
    basePath: '/api/auth',
    secret: e.BETTER_AUTH_SECRET,
    trustedOrigins: [e.APP_URL],
    // a failed Google or Discord sign-in (back button, an expired or mixed-up attempt) comes back to our sign-in page
    // with ?error=, never to Better Auth's own error page
    onAPIError: { errorURL: '/sign-in' },
    telemetry: { enabled: false },
    // Better Auth's own error lines, through safeErrorMessage: a failed session lookup's query error carries the
    // session token among its values (it reached the Worker logs on 18 Dec), and the database's reason is its cause
    logger: {
      log: (level, message, ...args) =>
        (level === 'error' ? console.error : console.warn)(
          '[auth] ' + [message, ...args].map(safeErrorMessage).filter(Boolean).join(': '),
        ),
    },
    disabledPaths: [
      '/sign-up/email',
      '/sign-in/email',
      // Google and Discord sign-in open only once their keys are set
      ...(social.length ? [] : ['/sign-in/social']),
      '/sign-out',
      '/request-password-reset',
      '/reset-password',
      '/get-session',
      '/list-sessions',
      '/update-session',
      '/revoke-session',
      '/revoke-sessions',
      '/revoke-other-sessions',
      '/update-user',
      '/change-password',
      '/set-password',
      '/change-email',
      '/delete-user',
      '/delete-user/callback',
      '/verify-password',
      '/send-verification-email',
      '/verify-email',
      '/list-accounts',
      '/link-social',
      '/unlink-account',
      '/refresh-token',
      '/get-access-token',
      '/account-info',
    ],
    verification: { storeIdentifier: 'hashed' },
    // existing accounts only: nobody is created through Google or Discord, and the provider's email must match an
    // account here (Google verifies its emails, so it may link; Discord links only when Better Auth sees it verified)
    socialProviders: {
      ...(social.includes('google')
        ? {
            google: {
              clientId: e.GOOGLE_CLIENT_ID!,
              clientSecret: e.GOOGLE_CLIENT_SECRET!,
              disableImplicitSignUp: true,
              prompt: 'select_account' as const,
            },
          }
        : {}),
      ...(social.includes('discord')
        ? {
            discord: {
              clientId: e.DISCORD_CLIENT_ID!,
              clientSecret: e.DISCORD_CLIENT_SECRET!,
              disableImplicitSignUp: true,
            },
          }
        : {}),
    },
    account: { accountLinking: { enabled: true, trustedProviders: ['google'], allowDifferentEmails: false } },
    database: drizzleAdapter(db(), {
      provider: 'pg',
      usePlural: true,
      schema: { users, sessions, accounts, verifications, rateLimits },
    }),
    user: {
      additionalFields: {
        role: { type: 'string', required: true, input: false },
      },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      autoSignIn: false,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: async ({ user, url }) => {
        // queued, not sent here, so the answer takes the same time whether or not the email has an account
        await enqueue('email.send', { ...(await sealPayload(resetPasswordEmail(user.email, url))), urgent: true });
        kick();
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      freshAge: 60 * 15,
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 10 },
        '/request-password-reset': { window: 60 * 15, max: 5 },
        '/reset-password': { window: 60 * 15, max: 10 },
      },
    },
    advanced: {
      cookiePrefix: 'aic',
      useSecureCookies: secure,
      ipAddress: e.CLIENT_IP_HEADER ? { ipAddressHeaders: [e.CLIENT_IP_HEADER] } : { disableIpTracking: true },
      database: { generateId: 'uuid' },
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => ({ data: { ...user, email: user.email.trim().toLowerCase() } }),
        },
      },
      session: {
        create: {
          before: async (session) => {
            const [u] = await db()
              .select({ deactivatedAt: users.deactivatedAt })
              .from(users)
              .where(eq(users.id, session.userId))
              .limit(1);
            if (!u || u.deactivatedAt) return false;
            return { data: session };
          },
          after: async (session) => {
            await db().update(users).set({ lastActiveAt: new Date() }).where(eq(users.id, session.userId));
          },
        },
      },
    },
    // must stay last: lets server actions set the session cookie through next/headers
    plugins: [nextCookies()],
  });
}

type Auth = ReturnType<typeof build>;
const holder = globalThis as unknown as { __aicAuth?: Auth };
const perRequest = new WeakMap<object, Auth>();

/** One instance per server process on Node. On Cloudflare Workers one per request, because the instance holds the
    database client and a Worker can't reuse another request's connection. */
export function getAuth(): Auth {
  const req = workerRequest();
  if (req) {
    let a = perRequest.get(req);
    if (!a) perRequest.set(req, (a = build()));
    return a;
  }
  holder.__aicAuth ??= build();
  return holder.__aicAuth;
}

/** hash a password the way sign-in checks it (for invites, the seed and admin-set passwords) */
export async function hashPassword(password: string): Promise<string> {
  const ctx = await getAuth().$context;
  return ctx.password.hash(password);
}
