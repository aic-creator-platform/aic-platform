/* The daily sync (lib/server/amazon/sync.ts) against the mock Amazon: rows land on the right links, tags made
   outside AIC go to the unmatched table, tags under 10 clicks are flagged masked, a second run changes nothing,
   rows Amazon stopped reporting go, and failures are recorded and alerted (only once retries are over). */
import { and, between, eq, inArray, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import {
  AmazonRequestError,
  AmazonServerError,
  addDays,
  collectPerformanceReport,
  type AmazonClient,
  type GroupRow,
} from '@/lib/server/amazon/client';
import { isQuietTag, mockAdvertiserId, mockClient } from '@/lib/server/amazon/mock';
import { syncBrand, syncWindow, tagKey, todayIn } from '@/lib/server/amazon/sync';
import { hasDb, testDb } from '../support/db';
import {
  closeAppDb,
  connectBrand,
  connection,
  daysAgo,
  makeBrand,
  makeCampaign,
  makeCreator,
  makeLink,
  makeUser,
  enrol,
} from './fixtures';

const AA = 'camp-sync-1';

function quietAdgroup(quiet: boolean): string {
  for (let i = 0; i < 500; i++) {
    const g = (quiet ? 'quiet-' : 'loud-') + i;
    if (isQuietTag(tagKey(AA, g, 'mc')) === quiet) return g;
  }
  throw new Error('no adgroup found');
}

describe.skipIf(!hasDb)('amazon sync (mock Amazon)', () => {
  const { db, client: pg } = testDb();
  let brandId = '';
  let loudLink = '';
  let quietLink = '';
  let importedLink = '';
  let quietCreator = '';
  const today = todayIn('UTC', new Date());
  const window = syncWindow('UTC', new Date());

  beforeAll(async () => {
    const b = await makeBrand(db);
    brandId = b.id;
    await connectBrand(db, brandId);
    const c = await makeCampaign(db, brandId, { aaCampaignId: AA });
    const loud = await makeCreator(db, ['manychat']);
    const quiet = await makeCreator(db, ['manychat']);
    quietCreator = quiet;
    const imported = await makeCreator(db, ['link-in-bio']);
    const loudGroup = quietAdgroup(false);
    const quietGroup = quietAdgroup(true);
    await enrol(db, c.id, loud, loudGroup);
    await enrol(db, c.id, quiet, quietGroup);
    await enrol(db, c.id, imported, 'imported-group');
    loudLink = await makeLink(db, {
      brandId,
      campaignId: c.id,
      creatorId: loud,
      placement: 'manychat',
      aaCampaignId: AA,
      aaAdgroupId: loudGroup,
      aaCreativeId: 'mc',
      createdAt: daysAgo(60),
    });
    quietLink = await makeLink(db, {
      brandId,
      campaignId: c.id,
      creatorId: quiet,
      placement: 'manychat',
      aaCampaignId: AA,
      aaAdgroupId: quietGroup,
      aaCreativeId: 'mc',
      createdAt: daysAgo(5),
    });
    importedLink = await makeLink(db, {
      brandId,
      campaignId: c.id,
      creatorId: imported,
      placement: 'link-in-bio',
      aaCampaignId: 'Console campaign',
      aaAdgroupId: 'Console group',
      aaCreativeId: 'console',
      source: 'imported',
    });
    // a figure Amazon no longer reports (inside the window), one outside the window, and an imported link's figure
    const old = { clicks: 99, purchases: 9, salesCents: 9999 };
    await db.insert(s.linkDailyMetrics).values([
      { linkId: quietLink, day: addDays(today, -20), ...old },
      { linkId: loudLink, day: addDays(today, -40), ...old },
      { linkId: importedLink, day: addDays(today, -3), ...old },
    ]);
  });
  afterAll(async () => {
    await pg.end();
    await closeAppDb();
  });

  async function figures() {
    return db
      .select()
      .from(s.linkDailyMetrics)
      .where(inArray(s.linkDailyMetrics.linkId, [loudLink, quietLink, importedLink]))
      .orderBy(s.linkDailyMetrics.linkId, s.linkDailyMetrics.day);
  }
  async function unmatched() {
    return db
      .select()
      .from(s.unmatchedDailyMetrics)
      .where(eq(s.unmatchedDailyMetrics.brandId, brandId))
      .orderBy(s.unmatchedDailyMetrics.day);
  }

  it('syncs the last 30 days onto the links and records an ok run', async () => {
    const r = await syncBrand(brandId, { client: mockClient(), trigger: 'daily' });
    expect(r.status).toBe('ok');
    expect(r.rowsIn).toBeGreaterThan(20);
    expect(window.endDate).toBe(today);
    expect(window.startDate).toBe(addDays(today, -29));

    const [run] = await db.select().from(s.syncRuns).where(eq(s.syncRuns.id, r.runId!));
    expect(run).toMatchObject({ status: 'ok', kind: 'amazon-daily', trigger: 'daily', rowsIn: r.rowsIn, error: null });
    expect(run.finishedAt).not.toBeNull();

    // the money engine is asked to rework the brand's statements for the synced days
    const recompute = await db
      .select({ key: s.jobs.dedupeKey })
      .from(s.jobs)
      .where(like(s.jobs.dedupeKey, `statements.recompute:%:${brandId}:${r.runId}`));
    expect(recompute.length).toBeGreaterThan(0);

    const conn = await connection(db, brandId);
    expect(conn.lastGoodSyncAt).not.toBeNull();
    expect(conn.lastSyncAt).toEqual(conn.lastGoodSyncAt);
    expect(conn.lastError).toBeNull();

    const rows = await figures();
    const loud = rows.filter((x) => x.linkId === loudLink && x.day >= window.startDate);
    expect(loud.length).toBeGreaterThan(20);
    expect(loud.every((x) => !x.masked)).toBe(true);
    expect(loud.reduce((t, x) => t + x.clicks, 0)).toBeGreaterThan(100);
    // halo totals are at least the promoted figures
    expect(loud.every((x) => x.totalSalesCents >= x.salesCents && x.totalPurchases >= x.purchases)).toBe(true);
  });

  it('flags a tag under 10 lifetime clicks as masked, with zeros', async () => {
    const quiet = (await figures()).filter((x) => x.linkId === quietLink);
    expect(quiet.length).toBeGreaterThan(0);
    expect(quiet.every((x) => x.masked && x.clicks === 0 && x.salesCents === 0)).toBe(true);
  });

  it('removes figures Amazon no longer reports in the window, and keeps the rest', async () => {
    const rows = await figures();
    expect(rows.find((x) => x.linkId === quietLink && x.day === addDays(today, -20))).toBeUndefined();
    expect(rows.find((x) => x.linkId === loudLink && x.day === addDays(today, -40))?.clicks).toBe(99);
    expect(rows.find((x) => x.linkId === importedLink && x.day === addDays(today, -3))?.clicks).toBe(99);
  });

  it('puts rows that match no link in unmatched_daily_metrics', async () => {
    const rows = await unmatched();
    expect(rows.length).toBeGreaterThan(10);
    expect(new Set(rows.map((x) => x.tagKey))).toEqual(new Set(['aic-mock-outside/brand-newsletter/email']));
  });

  it('gives the same result when run again', async () => {
    const before = (await figures()).map(({ syncedAt: _s, ...rest }) => rest);
    const beforeUnmatched = (await unmatched()).map(({ syncedAt: _s, ...rest }) => rest);
    const r = await syncBrand(brandId, { client: mockClient(), trigger: 'manual' });
    expect(r.status).toBe('ok');
    expect((await figures()).map(({ syncedAt: _s, ...rest }) => rest)).toEqual(before);
    expect((await unmatched()).map(({ syncedAt: _s, ...rest }) => rest)).toEqual(beforeUnmatched);
    const runs = await db.select().from(s.syncRuns).where(eq(s.syncRuns.brandId, brandId));
    expect(runs.filter((x) => x.status === 'ok')).toHaveLength(2);
  });

  it('rewrites only its own unmatched rows: ones a CSV import saved stay', async () => {
    const day = addDays(today, -2);
    await db.insert(s.unmatchedDailyMetrics).values([
      { brandId, day, tagKey: 'Console campaign/Console group/console', source: 'imported', clicks: 4 },
      { brandId, day, tagKey: 'stale/api/tag', source: 'api', clicks: 4 },
    ]);
    expect((await syncBrand(brandId, { client: mockClient() })).status).toBe('ok');
    const rows = await unmatched();
    expect(rows.find((r) => r.tagKey === 'Console campaign/Console group/console')).toMatchObject({
      source: 'imported',
      clicks: 4,
    });
    expect(rows.find((r) => r.tagKey === 'stale/api/tag')).toBeUndefined();
    expect(
      rows.filter((r) => r.source === 'api').every((r) => r.tagKey === 'aic-mock-outside/brand-newsletter/email'),
    ).toBe(true);
  });

  async function unsplit() {
    return db
      .select()
      .from(s.unsplitDailyMetrics)
      .where(eq(s.unsplitDailyMetrics.brandId, brandId))
      .orderBy(s.unsplitDailyMetrics.day);
  }

  it('adds what Amazon counts only in the campaign total, so links plus unsplit rows match it', async () => {
    const seen: GroupRow[] = [];
    const levels: string[] = [];
    const spy: AmazonClient = {
      ...mockClient(),
      streamGroupReport: (call, range, filter, level, onRows) => {
        levels.push(level);
        return mockClient().streamGroupReport(call, range, filter, level, (rows) => {
          seen.push(...rows);
          onRows(rows);
        });
      },
    };
    const r = await syncBrand(brandId, { client: spy });
    expect(r.status).toBe('ok');
    expect(levels).toEqual(['CAMPAIGN', 'ADGROUP']);
    const amazonClicks = seen
      .filter((x) => x.level === 'CAMPAIGN' && x.campaignId === AA && x.date >= window.startDate)
      .reduce((a, x) => a + x.clicks, 0);
    const linkClicks = (await figures())
      .filter((x) => (x.linkId === loudLink || x.linkId === quietLink) && x.day >= window.startDate)
      .reduce((a, x) => a + x.clicks, 0);
    const rows = await unsplit();
    expect(r.unsplit).toBe(rows.length);
    // the quiet creator's link is hidden, and so is their ad group (one link, under 10 clicks): the campaign's
    // total is the only place its clicks show, and they are the only creator it can be
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((x) => x.creatorId === quietCreator && x.day >= window.startDate)).toBe(true);
    const extra = rows.reduce((a, x) => a + x.clicks, 0);
    expect(extra).toBeGreaterThan(0);
    expect(linkClicks + extra).toBe(amazonClicks);
  });

  it('fails, keeping every figure, when Amazon refuses the grouped report: hidden sales never vanish', async () => {
    const before = { links: await figures(), hidden: await unsplit() };
    const refused: AmazonClient = {
      ...mockClient(),
      streamGroupReport: async () => {
        throw new AmazonRequestError('the performance report', 400, 'groupBy not supported');
      },
    };
    const r = await syncBrand(brandId, { client: refused, finalAttempt: false });
    expect(r.status).toBe('failed');
    expect({ links: await figures(), hidden: await unsplit() }).toEqual(before);
    expect((await syncBrand(brandId, { client: mockClient() })).unsplit).toBeGreaterThan(0);
  });

  describe('an answer worse than what is stored', () => {
    const silent = async () => 0;
    const cases: [string, AmazonClient][] = [
      ['an empty answer', { ...mockClient(), streamPerformanceReport: silent, streamGroupReport: silent }],
      ['empty creator and campaign totals', { ...mockClient(), streamGroupReport: silent }],
      [
        'a report cut off after its first days',
        {
          ...mockClient(),
          streamPerformanceReport: (call, range, filter, onRows) =>
            mockClient().streamPerformanceReport(call, range, filter, (rows) =>
              onRows(rows.filter((x) => x.date < addDays(range.startDate, 5))),
            ),
          streamGroupReport: (call, range, filter, level, onRows) =>
            mockClient().streamGroupReport(call, range, filter, level, (rows) =>
              onRows(rows.filter((x) => x.date < addDays(range.startDate, 5))),
            ),
        },
      ],
    ];
    it.each(cases)('%s changes nothing, fails the run and is tried again', async (_name, client) => {
      const before = { links: await figures(), hidden: await unsplit() };
      const good = (await connection(db, brandId)).lastGoodSyncAt;
      const r = await syncBrand(brandId, { client, finalAttempt: false });
      expect(r).toMatchObject({ status: 'failed', retry: true });
      expect(r.message).toContain('nothing was changed');
      expect({ links: await figures(), hidden: await unsplit() }).toEqual(before);
      expect((await connection(db, brandId)).lastGoodSyncAt).toEqual(good);
    });

    it('a brand with nothing stored yet may well have an empty report', async () => {
      const b = await makeBrand(db);
      await connectBrand(db, b.id);
      const r = await syncBrand(b.id, {
        client: { ...mockClient(), streamPerformanceReport: silent, streamGroupReport: silent },
      });
      expect(r.status).toBe('ok');
    });
  });

  describe('days that left the usual 30-day window', () => {
    const ranges: { startDate: string; endDate: string }[] = [];
    const spy: AmazonClient = {
      ...mockClient(),
      streamPerformanceReport: (call, range, filter, onRows) => {
        ranges.push({ ...range });
        return mockClient().streamPerformanceReport(call, range, filter, onRows);
      },
    };
    const lastGood = (n: number) =>
      db
        .update(s.amazonConnections)
        .set({ lastGoodSyncAt: daysAgo(n) })
        .where(eq(s.amazonConnections.brandId, brandId));

    it('are fetched again after an outage, as far back as Amazon keeps them', async () => {
      ranges.length = 0;
      await lastGood(40);
      expect((await syncBrand(brandId, { client: spy })).status).toBe('ok');
      expect(ranges[0].startDate).toBe(addDays(today, -69));
      await lastGood(400);
      await syncBrand(brandId, { client: spy });
      expect(ranges[1].startDate).toBe(addDays(today, -89));
      // and the next run is back to the usual window
      await syncBrand(brandId, { client: spy, trigger: 'daily', now: new Date(today + 'T12:00:00Z') });
      expect(ranges[2].startDate).toBe(addDays(today, -29));
    });

    it('never lose a figure: an older day Amazon reports less for stays as stored', async () => {
      const day = addDays(today, -45);
      await db
        .insert(s.linkDailyMetrics)
        .values({ linkId: loudLink, day, clicks: 9000, purchases: 3, salesCents: 12345 })
        .onConflictDoUpdate({
          target: [s.linkDailyMetrics.linkId, s.linkDailyMetrics.day],
          set: { clicks: 9000, purchases: 3, salesCents: 12345 },
        });
      await lastGood(40);
      expect((await syncBrand(brandId, { client: spy })).status).toBe('ok');
      expect((await figures()).find((x) => x.linkId === loudLink && x.day === day)).toMatchObject({
        clicks: 9000,
        salesCents: 12345,
      });
    });

    it('fall back to the usual 30 days when Amazon refuses the longer range', async () => {
      await lastGood(40);
      const picky: AmazonClient = {
        ...mockClient(),
        streamPerformanceReport: async (call, range, filter, onRows) => {
          if (range.startDate < window.startDate) throw new AmazonRequestError('the performance report', 400, 'range');
          return mockClient().streamPerformanceReport(call, range, filter, onRows);
        },
      };
      expect((await syncBrand(brandId, { client: picky })).status).toBe('ok');
    });
  });

  it('fails the sync (to be retried) when the grouped report hits a temporary error', async () => {
    const before = (await unsplit()).map(({ syncedAt: _s, id: _i, ...rest }) => rest);
    const flaky: AmazonClient = {
      ...mockClient(),
      streamGroupReport: async () => {
        throw new AmazonServerError('the performance report', 503);
      },
    };
    const r = await syncBrand(brandId, { client: flaky, finalAttempt: false });
    expect(r).toMatchObject({ status: 'failed', retry: true });
    expect((await unsplit()).map(({ syncedAt: _s, id: _i, ...rest }) => rest)).toEqual(before);
  });

  it('skips a brand with no profile chosen, without a run', async () => {
    const b = await makeBrand(db);
    await connectBrand(db, b.id, { profileId: null });
    const r = await syncBrand(b.id, { client: mockClient() });
    expect(r.status).toBe('skipped');
    expect(await db.select().from(s.syncRuns).where(eq(s.syncRuns.brandId, b.id))).toHaveLength(0);
  });

  it('asks for the brand’s own advertiser only, filling it in when the profile has one', async () => {
    const b = await makeBrand(db);
    await connectBrand(db, b.id, { profileId: '3000000101' });
    const filters: unknown[] = [];
    const spy: AmazonClient = {
      ...mockClient(),
      streamPerformanceReport: async (call, range, filter, onRows) => {
        filters.push(filter);
        return mockClient().streamPerformanceReport(call, range, filter, onRows);
      },
    };
    expect((await syncBrand(b.id, { client: spy })).status).toBe('ok');
    const advertiser = mockAdvertiserId('3000000101', 0);
    expect(filters).toEqual([{ advertiserIds: [advertiser] }]);
    expect((await connection(db, b.id)).advertiserId).toBe(advertiser);
  });

  it('fails a vendor profile with several advertisers and none chosen, asking someone to choose', async () => {
    const b = await makeBrand(db, { accountType: 'vendor' });
    await connectBrand(db, b.id, { profileId: '3000000102' });
    const r = await syncBrand(b.id, { client: mockClient() });
    expect(r).toMatchObject({ status: 'failed', retry: false });
    expect(r.message).toMatch(/Choose which advertiser/);
    const [run] = await db.select().from(s.syncRuns).where(eq(s.syncRuns.id, r.runId!));
    expect(run.error).toBe(r.message);
    expect((await connection(db, b.id)).status).toBe('failed');

    await db
      .update(s.amazonConnections)
      .set({ advertiserId: mockAdvertiserId('3000000102', 1) })
      .where(eq(s.amazonConnections.brandId, b.id));
    expect((await syncBrand(b.id, { client: mockClient() })).status).toBe('ok');
  });

  describe('failures', () => {
    const failing: AmazonClient = {
      ...mockClient(),
      streamPerformanceReport: async () => {
        throw new AmazonServerError('the performance report', 503);
      },
    };
    let failBrand = '';
    let failName = '';
    let admin = '';

    beforeAll(async () => {
      const b = await makeBrand(db);
      failBrand = b.id;
      failName = b.name;
      admin = await makeUser(db, 'admin');
      await connectBrand(db, failBrand, { accessToken: 'mock-at-secret-token-value' });
      await db
        .insert(s.platformSettings)
        .values({ key: 'sync-alerts', value: { enabled: true, recipients: ['ops@test.example', 'lee@test.example'] } })
        .onConflictDoUpdate({
          target: s.platformSettings.key,
          set: { value: { enabled: true, recipients: ['ops@test.example', 'lee@test.example'] } },
        });
    });

    const alertJobs = () =>
      db
        .select({ kind: s.jobs.kind })
        .from(s.jobs)
        .where(like(s.jobs.dedupeKey, `amazon.alert:sync-failed:${failBrand}:%`));

    it('records a failed run but holds the alert while the queue will retry', async () => {
      const r = await syncBrand(failBrand, { client: failing, finalAttempt: false });
      expect(r).toMatchObject({ status: 'failed', retry: true });
      const [run] = await db.select().from(s.syncRuns).where(eq(s.syncRuns.id, r.runId!));
      expect(run.status).toBe('failed');
      expect(run.error).toBe('Amazon had a server error while fetching the performance report (HTTP 503).');
      const conn = await connection(db, failBrand);
      expect(conn.status).toBe('connected');
      expect(conn.lastError).toBe(run.error);
      expect(await alertJobs()).toHaveLength(0);
    });

    it('alerts on the last attempt: Discord, each sync-alerts recipient, and the admins’ bell', async () => {
      const r = await syncBrand(failBrand, { client: failing, finalAttempt: true });
      expect(r).toMatchObject({ status: 'failed', retry: false });
      const conn = await connection(db, failBrand);
      expect(conn.status).toBe('failed');
      const kinds = (await alertJobs()).map((j) => j.kind).sort();
      expect(kinds).toEqual(['discord.send', 'email.send', 'email.send']);
      const bells = await db
        .select()
        .from(s.notifications)
        .where(and(eq(s.notifications.userId, admin), eq(s.notifications.href, '/admin/sync')));
      expect(bells.filter((n) => n.title === 'Amazon sync failed: ' + failName)).toHaveLength(1);
      // nothing secret in what was stored
      const runs = await db.select().from(s.syncRuns).where(eq(s.syncRuns.brandId, failBrand));
      for (const x of runs) expect(x.error ?? '').not.toMatch(/mock-at|mock-rt/);

      // a second failure the same day adds no second alert
      await syncBrand(failBrand, { client: failing });
      expect(await alertJobs()).toHaveLength(3);
      const again = await db
        .select()
        .from(s.notifications)
        .where(and(eq(s.notifications.userId, admin), eq(s.notifications.title, 'Amazon sync failed: ' + failName)));
      expect(again).toHaveLength(1);
    });

    it('stores a fixed sentence, never Amazon’s own words', async () => {
      const refused: AmazonClient = {
        ...mockClient(),
        streamPerformanceReport: async () => {
          throw new AmazonRequestError('the performance report', 400, 'Invalid date range near "20261299" for ENTITY1');
        },
      };
      const r = await syncBrand(failBrand, { client: refused, finalAttempt: false });
      expect(r.message).toBe('Amazon refused the request for the performance report (HTTP 400).');
      const [run] = await db.select().from(s.syncRuns).where(eq(s.syncRuns.id, r.runId!));
      expect(run.error).toBe(r.message);
      expect((await connection(db, failBrand)).lastError).toBe(r.message);
    });

    it('keeps unexpected errors out of the stored message', async () => {
      const broken: AmazonClient = {
        ...mockClient(),
        streamPerformanceReport: async () => {
          throw new Error('postgres://user:password@host/db exploded');
        },
      };
      const r = await syncBrand(failBrand, { client: broken, finalAttempt: false });
      expect(r.message).toBe('An unexpected error stopped the sync. The server log has the details.');
      expect(r.retry).toBe(true);
    });

    it('is healthy again after the next good sync', async () => {
      const r = await syncBrand(failBrand, { client: mockClient() });
      expect(r.status).toBe('ok');
      const conn = await connection(db, failBrand);
      expect(conn.status).toBe('connected');
      expect(conn.lastError).toBeNull();
    });
  });

  it('never leaves figures half-written: a run writes everything or nothing', async () => {
    const stale = addDays(today, -21);
    await db.insert(s.linkDailyMetrics).values({ linkId: quietLink, day: stale, clicks: 5 });
    const total = async () =>
      (
        await db
          .select({ n: sql<number>`coalesce(sum(clicks), 0)::int` })
          .from(s.linkDailyMetrics)
          .where(
            and(
              eq(s.linkDailyMetrics.linkId, loudLink),
              between(s.linkDailyMetrics.day, window.startDate, window.endDate),
            ),
          )
      )[0].n;
    const before = await total();
    const bad: AmazonClient = {
      ...mockClient(),
      // every row doubled, plus one the database refuses (NaN clicks): the write fails part-way
      streamPerformanceReport: async (call, range, filter, onRows) => {
        const rows = await collectPerformanceReport(mockClient(), call, range, filter);
        onRows(rows);
        onRows(rows);
        onRows([{ ...rows[rows.length - 1], clicks: Number.NaN }]);
        return rows.length * 2 + 1;
      },
    };
    const r = await syncBrand(brandId, { client: bad, finalAttempt: false });
    expect(r.status).toBe('failed');
    expect(await total()).toBe(before);
    const kept = await db
      .select()
      .from(s.linkDailyMetrics)
      .where(and(eq(s.linkDailyMetrics.linkId, quietLink), eq(s.linkDailyMetrics.day, stale)));
    expect(kept).toHaveLength(1);
  });
});
