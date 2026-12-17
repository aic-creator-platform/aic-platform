/* AIC Creator Platform: the scheduler's door. Called every 5 minutes by the Cloudflare Cron Trigger in worker.ts with
   `Authorization: Bearer <CRON_SECRET>`; runs the background jobs that are due. Only the live Worker may call it
   against the live database: any other runner would take live jobs and run them with its own (older) code. Anything else gets a plain 404, so the route doesn't advertise itself. */
import { env } from '@/lib/server/env';
import { safeEqual } from '@/lib/server/crypto';
import { scheduleAmazon } from '@/lib/server/amazon/jobs';
import { scheduleMeta } from '@/lib/server/meta/jobs';
import { pruneJobs, runDueJobs } from '@/lib/server/jobs';
import { scheduleMoney } from '@/lib/server/money/jobs';
import { pruneLimits } from '@/lib/server/limits';
import { scheduleReports } from '@/lib/server/reports/jobs';

export const dynamic = 'force-dynamic';

async function handle(request: Request) {
  const auth = request.headers.get('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token || !(await safeEqual(token, env().CRON_SECRET))) return new Response('Not found', { status: 404 });
  const now = new Date();
  // recurring work first (each schedule queues with a dedupe key, so calling it every few minutes is safe)
  await Promise.all([scheduleAmazon(now), scheduleMeta(now), scheduleMoney(now), scheduleReports(now)]);
  // stop claiming new jobs after 8 seconds: the host ends the request soon after, and anything left runs next time
  const result = await runDueJobs({ limit: 50, budgetMs: Number(process.env.CRON_BUDGET_MS) || 8_000 });
  await Promise.all([pruneLimits(), pruneJobs()]);
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
}

export const GET = handle;
export const POST = handle;
