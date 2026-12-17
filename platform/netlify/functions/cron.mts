/* AIC Creator Platform: the scheduler on Netlify (staging). Every 5 minutes it calls the app's job runner, which runs
   due background jobs and queues the Amazon sync, statement recomputes and report emails. On Cloudflare
   Workers (live) a Cron Trigger makes the same call. Needs APP_URL and CRON_SECRET in the site's environment. */
export default async function handler(): Promise<Response> {
  const base = process.env.APP_URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) return new Response('APP_URL and CRON_SECRET must be set', { status: 500 });
  const res = await fetch(base.replace(/\/+$/, '') + '/api/cron/jobs', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + secret },
    signal: AbortSignal.timeout(25_000),
  });
  return new Response(null, { status: res.ok ? 204 : 502 });
}

export const config = { schedule: '*/5 * * * *' };
