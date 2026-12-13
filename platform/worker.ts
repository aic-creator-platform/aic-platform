/* AIC Creator Platform: the Worker on Cloudflare. Every request goes to the app OpenNext builds into .open-next/.
   The Cron Trigger (every 5 minutes, wrangler.jsonc) runs the background jobs by calling the app's own
   /api/cron/jobs inside this Worker, with the scheduler's secret, the same call Netlify's scheduled function makes
   on staging. */
// @ts-expect-error: written by `opennextjs-cloudflare build`
import app from './.open-next/worker.js';

type Env = Record<string, unknown>;
type Ctx = { waitUntil(promise: Promise<unknown>): void; passThroughOnException(): void };

const worker = {
  fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
    return app.fetch(request, env, ctx);
  },

  async scheduled(_controller: unknown, env: Env, ctx: Ctx): Promise<void> {
    const base = String(env.APP_URL ?? '').replace(/\/+$/, '');
    const secret = String(env.CRON_SECRET ?? '');
    if (!base || !secret) throw new Error('APP_URL and CRON_SECRET must be set on the Worker');
    const res: Response = await app.fetch(
      new Request(base + '/api/cron/jobs', { method: 'POST', headers: { Authorization: 'Bearer ' + secret } }),
      env,
      ctx,
    );
    if (!res.ok) throw new Error('The job run answered ' + res.status);
  },
};

export default worker;
