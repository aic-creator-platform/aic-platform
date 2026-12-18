/* The Amazon schedule and job handlers (lib/server/amazon/jobs.ts): one sync per connected brand in each 4-hour UTC
   slot and one link sweep per day, however often the scheduler calls, none for brands that can't sync, and the
   handlers run against the mock. */
import { eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import { AMAZON_JOBS, scheduleAmazon } from '@/lib/server/amazon/jobs';
import { hasDb, testDb, uid } from '../support/db';
import { closeAppDb, connectBrand, enrol, makeBrand, makeCampaign, makeCreator } from './fixtures';

describe.skipIf(!hasDb)('amazon jobs', () => {
  const { db, client: pg } = testDb();
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    for (const k of ['connected', 'failed', 'noProfile', 'expired', 'disconnected', 'archived']) {
      ids[k] = (await makeBrand(db)).id;
    }
    await connectBrand(db, ids.connected);
    await connectBrand(db, ids.failed, { status: 'failed' });
    await connectBrand(db, ids.noProfile, { profileId: null });
    await connectBrand(db, ids.expired, { status: 'expired' });
    await connectBrand(db, ids.disconnected, { status: 'disconnected' });
    await connectBrand(db, ids.archived);
    await db.update(s.brands).set({ archivedAt: new Date() }).where(eq(s.brands.id, ids.archived));
  });
  afterAll(async () => {
    await pg.end();
    await closeAppDb();
  });

  const syncJobs = () =>
    db
      .select({ key: s.jobs.dedupeKey, kind: s.jobs.kind, max: s.jobs.maxAttempts })
      .from(s.jobs)
      .where(like(s.jobs.dedupeKey, 'amazon.sync:%:2031-03-0%'));

  const mine = async () =>
    (await syncJobs()).filter((j) => Object.values(ids).some((id) => j.key!.includes(id))).map((j) => j.key!);

  it('queues one sync per connected brand in each 4-hour slot, however often it runs', async () => {
    for (const t of ['00:00', '00:05', '03:59', '04:00', '07:59', '13:30', '20:00', '23:59']) {
      await scheduleAmazon(new Date(`2031-03-01T${t}:00Z`));
    }
    const slots = ['T00', 'T04', 'T12', 'T20'];
    expect((await mine()).sort()).toEqual(
      slots.flatMap((h) => [ids.connected, ids.failed].map((id) => `amazon.sync:${id}:2031-03-01${h}`)).sort(),
    );
    expect((await syncJobs()).filter((j) => j.key!.includes(ids.connected)).every((j) => j.max === 4)).toBe(true);
  });

  it('queues one link sweep per connected brand per day', async () => {
    // the scheduler calls above ran eight times on 2031-03-01
    const sweeps = await db
      .select({ key: s.jobs.dedupeKey })
      .from(s.jobs)
      .where(
        inArray(s.jobs.dedupeKey, [
          `amazon.links-brand:${ids.connected}:2031-03-01`,
          `amazon.links-brand:${ids.expired}:2031-03-01`,
        ]),
      );
    expect(sweeps.map((j) => j.key)).toEqual([`amazon.links-brand:${ids.connected}:2031-03-01`]);
    // the next day queues the next day's
    await scheduleAmazon(new Date('2031-03-02T00:00:00Z'));
    expect((await mine()).filter((k) => k === `amazon.sync:${ids.connected}:2031-03-02T00`)).toHaveLength(1);
    const next = await db
      .select({ key: s.jobs.dedupeKey })
      .from(s.jobs)
      .where(eq(s.jobs.dedupeKey, `amazon.links-brand:${ids.connected}:2031-03-02`));
    expect(next).toHaveLength(1);
  });

  it('runs the sync handler against the mock', async () => {
    const [job] = await db
      .insert(s.jobs)
      .values({ kind: 'amazon.sync', payload: { brandId: ids.connected, trigger: 'daily' }, attempts: 1 })
      .returning({ id: s.jobs.id });
    await AMAZON_JOBS['amazon.sync']({ brandId: ids.connected, trigger: 'daily' }, { jobId: job.id });
    const runs = await db.select().from(s.syncRuns).where(eq(s.syncRuns.brandId, ids.connected));
    expect(runs.map((r) => [r.status, r.trigger])).toEqual([['ok', 'daily']]);
  });

  it('runs the link handlers, and refuses a malformed payload', async () => {
    const c = await makeCampaign(db, ids.connected);
    const creator = await makeCreator(db, ['manychat']);
    await enrol(db, c.id, creator, 'job-' + uid());
    await AMAZON_JOBS['amazon.links']({ campaignId: c.id, creatorId: creator }, { jobId: 0 });
    const links = await db.select().from(s.trackingLinks).where(eq(s.trackingLinks.creatorId, creator));
    // ManyChat brings the ManyChat growth link
    expect(links.map((l) => l.placement).sort()).toEqual(['manychat', 'manychat-growth']);
    await AMAZON_JOBS['amazon.links-brand']({ brandId: ids.connected }, { jobId: 0 });
    await expect(AMAZON_JOBS['amazon.sync']({ brandId: 'not-a-uuid' }, { jobId: 0 })).rejects.toThrow();
  });
});
