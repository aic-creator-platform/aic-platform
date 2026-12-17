/* AIC Creator Platform: the server's settings, checked once on first use. A missing or malformed value stops the
   server with a message naming it, instead of failing later in the middle of a request. Values never reach the
   browser: this module is server-only. */
import 'server-only';
import { z } from 'zod';

const base64Key = z
  .string()
  .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 random bytes, base64-encoded');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    /** the app's own origin, no trailing slash: https://app.aicattribution.com */
    APP_URL: z.url().transform((v) => v.replace(/\/+$/, '')),
    DATABASE_URL: z.string().min(1),
    BETTER_AUTH_SECRET: z.string().min(32),
    /** encrypts Amazon and Meta tokens and other secrets at rest (AES-256-GCM) */
    ENCRYPTION_KEY: base64Key,
    /** the key before the last rotation, so older values still decrypt until they're re-encrypted */
    ENCRYPTION_KEY_PREVIOUS: base64Key.optional(),
    /** sent as `Authorization: Bearer ...` by the scheduler that calls /api/cron/* */
    CRON_SECRET: z.string().min(24),
    /** the header the host sets to the visitor's real IP and overwrites whatever the visitor sent (Cloudflare:
        cf-connecting-ip). Required in production: rate limits and the audit
        log trust it. Locally there's no proxy, so it's left unset and every request counts as one visitor. */
    CLIENT_IP_HEADER: z.string().toLowerCase().optional(),
    EMAIL_TRANSPORT: z.enum(['log', 'resend']).default('log'),
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().default('AIC Creator Platform <no-reply@aicattribution.com>'),
    /** 'mock' answers like Amazon from local fixtures until AIC's API access is approved. Off this machine it must be
        set explicitly, and 'mock' also needs AMAZON_ALLOW_MOCK=true (staging only), so live can never quietly run on
        made-up figures. */
    AMAZON_MODE: z.enum(['mock', 'live']).optional(),
    AMAZON_ALLOW_MOCK: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
    AMAZON_CLIENT_ID: z.string().optional(),
    /** Google and Discord sign-in, for people who already have an account (matched by email); off until set */
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    DISCORD_CLIENT_ID: z.string().optional(),
    DISCORD_CLIENT_SECRET: z.string().optional(),
    AMAZON_CLIENT_SECRET: z.string().optional(),
    /** Meta (Instagram and Facebook). 'mock' answers like Meta from fixtures until AIC's Meta app is set up; like
        Amazon, off this machine 'mock' also needs META_ALLOW_MOCK=true (staging only). */
    META_MODE: z.enum(['mock', 'live']).optional(),
    META_ALLOW_MOCK: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
    /** the Meta app (App settings > Basic): Facebook Login, and the signature on Meta's deletion requests */
    META_APP_ID: z.string().optional(),
    META_APP_SECRET: z.string().optional(),
    /** the Instagram product inside the same Meta app (Instagram > API setup with Instagram login): its own id and
        secret, used for "Sign in with Instagram". Left unset, only Facebook login is offered. */
    INSTAGRAM_APP_ID: z.string().optional(),
    INSTAGRAM_APP_SECRET: z.string().optional(),
  })
  .superRefine((e, ctx) => {
    if (e.EMAIL_TRANSPORT === 'resend' && !e.RESEND_API_KEY)
      ctx.addIssue({ code: 'custom', path: ['RESEND_API_KEY'], message: 'required when EMAIL_TRANSPORT=resend' });
    if (e.AMAZON_MODE === 'live' && (!e.AMAZON_CLIENT_ID || !e.AMAZON_CLIENT_SECRET))
      ctx.addIssue({ code: 'custom', path: ['AMAZON_CLIENT_ID'], message: 'required when AMAZON_MODE=live' });
    if (e.META_MODE === 'live' && (!e.META_APP_ID || !e.META_APP_SECRET))
      ctx.addIssue({ code: 'custom', path: ['META_APP_ID'], message: 'required when META_MODE=live' });
    const local = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(e.APP_URL);
    if (e.NODE_ENV === 'production' && !local && !e.APP_URL.startsWith('https://'))
      ctx.addIssue({ code: 'custom', path: ['APP_URL'], message: 'must be https in production' });
    if (e.NODE_ENV === 'production' && !local && !e.CLIENT_IP_HEADER)
      ctx.addIssue({ code: 'custom', path: ['CLIENT_IP_HEADER'], message: 'required in production' });
    if (e.NODE_ENV === 'production' && !local && e.CLIENT_IP_HEADER === 'x-forwarded-for')
      ctx.addIssue({
        code: 'custom',
        path: ['CLIENT_IP_HEADER'],
        message: 'x-forwarded-for can be set by the visitor',
      });
    if (e.NODE_ENV === 'production' && !local && !e.AMAZON_MODE)
      ctx.addIssue({ code: 'custom', path: ['AMAZON_MODE'], message: 'set it to live (or mock on staging)' });
    if (e.NODE_ENV === 'production' && !local && e.AMAZON_MODE === 'mock' && !e.AMAZON_ALLOW_MOCK)
      ctx.addIssue({
        code: 'custom',
        path: ['AMAZON_MODE'],
        message: 'mock needs AMAZON_ALLOW_MOCK=true (staging only)',
      });
    if (e.NODE_ENV === 'production' && !local && e.META_MODE === 'mock' && !e.META_ALLOW_MOCK)
      ctx.addIssue({ code: 'custom', path: ['META_MODE'], message: 'mock needs META_ALLOW_MOCK=true (staging only)' });
    if (e.NODE_ENV === 'production' && !local && e.EMAIL_TRANSPORT === 'log')
      ctx.addIssue({ code: 'custom', path: ['EMAIL_TRANSPORT'], message: 'use resend outside this machine' });
  });

export type Env = Omit<z.infer<typeof schema>, 'AMAZON_MODE'> & { AMAZON_MODE: 'mock' | 'live' };

let cached: Env | undefined;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    // names only, never values
    const problems = parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('; ');
    throw new Error('Server settings are missing or invalid: ' + problems);
  }
  // locally (and in tests) an unset mode means the mock
  cached = { ...parsed.data, AMAZON_MODE: parsed.data.AMAZON_MODE ?? 'mock' };
  return cached;
}
