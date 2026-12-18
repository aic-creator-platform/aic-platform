/* Background work that used to go wrong without anyone knowing (the review of 18 Dec): syncs that silently stopped, a
   month locked for good on figures that had stopped arriving, and a password reset waiting behind a bulk send. */
import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import { alertStaleSyncs, scheduleAmazon } from '@/lib/server/amazon/jobs';
import { db } from '@/lib/server/db';
import { enqueue, runDueJobs } from '@/lib/server/jobs';
import { computeMonth } from '@/lib/server/money/statements';
import { approveStatements, lockStatements } from '@/lib/server/money/workflow';
import type { Viewer } from '@/lib/server/viewer';
import { hasDb } from './support/db';
import { connectBrand } from './amazon/fixtures';
import { closeDb, makeUser, makeWorld, sale, SETTINGS, statementOf } from './money/fixtures';

describe.skipIf(!hasDb)('background work', () => {
  let admin: Viewer;
  beforeAll(async () => {
    admin = await makeUser('admin');
  });
  afterAll(closeDb);

  const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000);
  const setSync = (brandId: string, lastGoodSyncAt: Date | null) =>
    db().update(s.amazonConnections).set({ lastGoodSyncAt }).where(eq(s.amazonConnections.brandId, brandId));

  it('tells the admins once a day when a connected brand has had no good sync for 10 hours', async () => {
    const [stale, fresh] = [await makeWorld(), await makeWorld()];
    for (const w of [stale, fresh]) await connectBrand(db() as never, w.brandId);
    await setSync(stale.brandId, hoursAgo(11));
    await setSync(fresh.brandId, hoursAgo(3));
    const alerts = async (brandId: string) =>
      (
        await db()
          .select({ kind: s.jobs.kind })
          .from(s.jobs)
          .where(like(s.jobs.dedupeKey, `amazon.alert:sync-failed:${brandId}:%`))
      ).map((j) => j.kind);
    await alertStaleSyncs(new Date());
    const first = await alerts(stale.brandId);
    expect(first).toContain('discord.send');
    expect(first).toContain('email.send'); // the admins, as no recipients are set
    expect(await alerts(fresh.brandId)).toEqual([]);
    await alertStaleSyncs(new Date());
    expect(await alerts(stale.brandId)).toHaveLength(first.length);
  });

  it('keeps syncing an archived brand while its last clicks can still earn, then stops', async () => {
    const day = 86_400_000;
    const queued = async (archivedDaysAgo: number) => {
      const w = await makeWorld();
      await connectBrand(db() as never, w.brandId);
      await db()
        .update(s.brands)
        .set({ archivedAt: new Date(Date.now() - archivedDaysAgo * day) })
        .where(eq(s.brands.id, w.brandId));
      await scheduleAmazon(new Date());
      return (
        await db()
          .select()
          .from(s.jobs)
          .where(like(s.jobs.dedupeKey, `amazon.sync:${w.brandId}:%`))
      ).length;
    };
    expect(await queued(10)).toBe(1);
    expect(await queued(60)).toBe(0);
  });

  it('won’t lock a month for good on figures that stopped arriving', async () => {
    const w = await makeWorld();
    await sale(w.creators[0].links.manychat, '2024-03-10', 50_000);
    const ctx = { today: '2024-06-01', settings: SETTINGS };
    await computeMonth('2024-03', { brandIds: [w.brandId], ...ctx });
    const id = (await statementOf(w.creators[0].id, w.brandId, '2024-03'))!.id;
    await approveStatements(admin, [id], ctx);
    await connectBrand(db() as never, w.brandId);
    await setSync(w.brandId, new Date('2024-03-20T08:00:00Z'));
    await expect(lockStatements(admin, [id], ctx)).rejects.toThrow(
      /last had figures from Amazon on Mar 20.*March 2024/,
    );
    await setSync(w.brandId, new Date('2024-04-20T08:00:00Z'));
    expect((await lockStatements(admin, [id], ctx)).changed).toBe(1);
  });

  it('sends what someone is waiting for before a bulk send queued earlier', async () => {
    await db().delete(s.jobs);
    const message = (to: string) => ({ to, subject: 'x', text: 'x', html: '<p>x</p>' });
    for (let i = 0; i < 5; i++)
      await enqueue('email.send', message(`bulk-${i}@test.example`), { runAt: new Date(Date.now() - 60_000) });
    await enqueue('email.send', { ...message('reset@test.example'), urgent: true });
    await runDueJobs({ limit: 1 });
    const done = await db()
      .select()
      .from(s.jobs)
      .where(and(eq(s.jobs.kind, 'email.send'), eq(s.jobs.status, 'done')));
    expect(done).toHaveLength(1);
    expect(done[0].payload).toMatchObject({ urgent: true });
  });
});
