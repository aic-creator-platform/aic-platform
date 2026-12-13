/* AIC Creator Platform: the app's database handle.
   - On Node (local, Netlify staging): one pool per server process, kept across hot reloads in development so they
     don't leak connections.
   - On Cloudflare Workers (live): one small client per request. A Worker can't reuse a connection opened by another
     request, so the client is keyed to the request's own context and goes away with it. It connects through
     Hyperdrive when the Worker has that binding (pooled next to the database), otherwise straight to DATABASE_URL.
     A Worker may hold only a few connections at once, hence max 4. */
import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { createDb, type Db } from '@/db/client';
import { env } from './env';

const onWorkers = typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';

/** On Workers, the current request's own context object (anything holding a connection is keyed to it); null on
    Node, where one process-wide pool serves every request. */
export function workerRequest(): object | null {
  return onWorkers ? getCloudflareContext().ctx : null;
}

const holder = globalThis as unknown as { __aicDb?: Db };
const perRequest = new WeakMap<object, Db>();

export function db(): Db {
  if (onWorkers) {
    const { env: bindings, ctx } = getCloudflareContext();
    let d = perRequest.get(ctx);
    if (!d) {
      const hyperdrive = (bindings as { HYPERDRIVE?: { connectionString: string } }).HYPERDRIVE;
      d = createDb(hyperdrive?.connectionString ?? env().DATABASE_URL, { max: 4 }).db;
      perRequest.set(ctx, d);
    }
    return d;
  }
  if (!holder.__aicDb) holder.__aicDb = createDb(env().DATABASE_URL).db;
  return holder.__aicDb;
}
