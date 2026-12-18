/* A size check for the statement run: 2,000 creators across 50 brands, a month of daily figures (about 360,000 rows),
   creator, campaign and brand rules changing mid-month, and retainers. It times the run (printed), checks a second
   run changes nothing, and checks 25 statements against pricing every day in memory. March 2025 belongs to this
   file alone. */
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import { db } from '@/lib/server/db';
import { commissionCents } from '@/lib/server/money/maths';
import { loadRuleBook, type Placement } from '@/lib/server/money/rules';
import { computeMonth } from '@/lib/server/money/statements';
import { approveStatements, lockStatements, markPaid } from '@/lib/server/money/workflow';
import { hasDb, uid } from '../support/db';
import { closeDb, makeUser, PLACEMENTS, SETTINGS, statementOf } from './fixtures';

const BRANDS = 50;
const CREATORS = 2_000; // with links on two brands each: 4,000 statements with sales
const RETAINER_ONLY = 50; // 50 more creators with a retainer and no links

describe.skipIf(!hasDb)('statement run at size', () => {
  afterAll(closeDb);
  let brandIds: string[] = [];

  it('recomputes a month for 2,000 creators and 50 brands', { timeout: 600_000 }, async () => {
    const run = uid() + uid();
    const setupStart = Date.now();
    const brands = await db()
      .insert(s.brands)
      .values(
        Array.from({ length: BRANDS }, (_, i) => ({ slug: `pb-${run}-${i}`, name: `Perf Brand ${i}`, initials: 'PB' })),
      )
      .returning({ id: s.brands.id });
    brandIds = brands.map((b) => b.id);
    await db()
      .insert(s.commissionRules)
      .values(
        brands.map((b, i) => ({
          brandId: b.id,
          effectiveFrom: '2020-01-01',
          rateManychatBps: 800 + i,
          rateLinkInBioBps: 600 + i,
          rateFbBioBps: 400 + i,
          rateManychatGrowthBps: 800 + i,
        })),
      );
    // ten brands change their default on March 16
    await db()
      .insert(s.commissionRules)
      .values(
        brands.slice(0, 10).map((b, i) => ({
          brandId: b.id,
          effectiveFrom: '2025-03-16',
          rateManychatBps: 1_000 + i,
          rateLinkInBioBps: 900 + i,
          rateFbBioBps: 0,
          rateManychatGrowthBps: 1_000 + i,
        })),
      );
    // every other brand's campaign has its own rates
    const campaigns = await db()
      .insert(s.campaigns)
      .values(
        brands.map((b, i) => ({
          brandId: b.id,
          slug: `pc-${run}-${i}`,
          name: 'Perf campaign',
          productName: 'Product',
          startsOn: '2020-01-01',
          aaCampaignId: `paa-${run}-${i}`,
          rateManychatBps: i % 2 ? 1_500 : null,
          rateLinkInBioBps: i % 2 ? 1_100 : null,
          rateFbBioBps: i % 2 ? 700 : null,
          rateManychatGrowthBps: i % 2 ? 1_500 : null,
        })),
      )
      .returning({ id: s.campaigns.id });
    // twenty campaigns get a dated campaign rule from March 12 (half of them had their own rates, half followed)
    await db()
      .insert(s.commissionRules)
      .values(
        campaigns.slice(10, 30).map((c, i) => ({
          brandId: brandIds[10 + i],
          campaignId: c.id,
          effectiveFrom: '2025-03-12',
          rateManychatBps: 1_300 + i,
          rateLinkInBioBps: 500,
          rateFbBioBps: 900,
          rateManychatGrowthBps: 1_300 + i,
        })),
      );
    const creators = (await db().execute(sql`
      insert into creators (slug, name, email, status)
      select 'pcr-' || ${run} || '-' || g, 'Perf Creator ' || g, 'pcr-' || ${run} || '-' || g || '@test.example', 'active'
      from generate_series(1, ${CREATORS + RETAINER_ONLY}) g
      returning id
    `)) as unknown as { id: string }[];
    expect(creators).toHaveLength(CREATORS + RETAINER_ONLY);

    // each creator with links works with two brands, three placements each
    const pairsOf = (i: number) => [i % BRANDS, (i * 7 + 3) % BRANDS]; // never equal: 6i + 3 is odd
    const links: object[] = [];
    const enrolments: object[] = [];
    creators.slice(0, CREATORS).forEach((c, i) => {
      for (const k of pairsOf(i))
        enrolments.push({ campaign_id: campaigns[k].id, creator_id: c.id, adgroup: `pag-${i}` });
    });
    creators.slice(CREATORS).forEach((c, i) => {
      enrolments.push({ campaign_id: campaigns[i % BRANDS].id, creator_id: c.id, adgroup: `pag-r${i}` });
    });
    // every creator is active on their brands' campaigns (retainers need it)
    await db().execute(sql`
      insert into campaign_creators (campaign_id, creator_id, status, aa_adgroup_id, joined_at)
      select v.campaign_id, v.creator_id, 'active', v.adgroup, '2020-01-01T12:00:00Z'::timestamptz
      from jsonb_to_recordset(${JSON.stringify(enrolments)}::jsonb) as v(campaign_id uuid, creator_id uuid, adgroup text)
    `);
    creators.slice(0, CREATORS).forEach((c, i) => {
      for (const k of pairsOf(i)) {
        for (const p of PLACEMENTS) {
          links.push({
            brand_id: brandIds[k],
            campaign_id: campaigns[k].id,
            creator_id: c.id,
            placement: p,
            aa: `paa-${run}-${k}`,
            adgroup: `pag-${i}`,
            creative: p,
          });
        }
      }
    });
    await db().execute(sql`
      insert into tracking_links (brand_id, campaign_id, creator_id, placement, url, aa_campaign_id, aa_adgroup_id, aa_creative_id)
      select v.brand_id, v.campaign_id, v.creator_id, v.placement::placement, 'https://www.amazon.com/dp/B000PERF', v.aa, v.adgroup, v.creative
      from jsonb_to_recordset(${JSON.stringify(links)}::jsonb)
        as v(brand_id uuid, campaign_id uuid, creator_id uuid, placement text, aa text, adgroup text, creative text)
    `);
    await db().execute(sql`
      insert into link_daily_metrics (link_id, day, clicks, purchases, units_sold, sales_cents, total_sales_cents)
      select l.id, d::date, 20, 1, 1,
        (hashtext(l.id::text || d::text)::bigint + 2147483648) % 9000,
        (hashtext(l.id::text || d::text)::bigint + 2147483648) % 9000 + 500
      from tracking_links l
      cross join generate_series('2025-03-01'::date, '2025-03-31'::date, interval '1 day') d
      where l.brand_id = any(${'{' + brandIds.join(',') + '}'}::uuid[])
    `);
    // 400 creators with their own rules (half starting mid-month), 200 of them with a retainer; and the
    // retainer-only creators
    const own = Array.from({ length: 400 }, (_, i) => ({
      brandId: brandIds[pairsOf(i)[0]],
      creatorId: creators[i].id,
      effectiveFrom: i % 2 ? '2025-03-10' : '2025-01-01',
      rateManychatBps: 1_200 + (i % 5),
      rateLinkInBioBps: 1_000,
      rateFbBioBps: i % 3 ? 800 : 0,
      rateManychatGrowthBps: 1_200 + (i % 5),
      retainerCents: i < 200 ? 30_000 + i : 0,
    }));
    const retainerOnly = creators.slice(CREATORS).map((c, i) => ({
      brandId: brandIds[i % BRANDS],
      creatorId: c.id,
      effectiveFrom: '2025-01-01',
      retainerCents: 50_000,
    }));
    // twenty creators with their own terms on one campaign from March 8, half with a campaign retainer
    const terms = Array.from({ length: 20 }, (_, j) => {
      const i = 400 + j;
      const k = pairsOf(i)[0];
      return {
        brandId: brandIds[k],
        campaignId: campaigns[k].id,
        creatorId: creators[i].id,
        effectiveFrom: j % 2 ? '2025-03-08' : '2025-02-01',
        rateManychatBps: 2_000 + j,
        rateLinkInBioBps: 1_500,
        rateFbBioBps: 700,
        rateManychatGrowthBps: 2_000 + j,
        retainerCents: j % 2 ? 0 : 7_500,
      };
    });
    await db()
      .insert(s.commissionRules)
      .values([...own, ...retainerOnly, ...terms]);
    const [{ n: dailyRows }] = (await db().execute(sql`
      select count(*)::int as n from link_daily_metrics d join tracking_links l on l.id = d.link_id
      where l.brand_id = any(${'{' + brandIds.join(',') + '}'}::uuid[])
    `)) as unknown as { n: number }[];
    const setupMs = Date.now() - setupStart;

    const opts = { brandIds, today: '2025-04-05', settings: SETTINGS };
    const first = await computeMonth('2025-03', opts);
    const expected = CREATORS * 2 + RETAINER_ONLY;
    expect(first).toMatchObject({
      status: 'open',
      finalThrough: '2025-03-21',
      statements: expected,
      created: expected,
      updated: 0,
    });
    const second = await computeMonth('2025-03', opts);
    expect(second).toMatchObject({ statements: expected, created: 0, updated: expected });

    console.info(
      `[money perf] ${CREATORS} creators, ${BRANDS} brands, ${links.length} links, ${dailyRows} daily rows ` +
        `(setup ${setupMs} ms): first run ${first.ms} ms (${first.created} statements created), ` +
        `second run ${second.ms} ms (${second.updated} updated)`,
    );
    expect(first.ms).toBeLessThan(30_000); // about 2.5 s on the development machine

    // 25 statements checked against pricing every day in memory with the rule book
    const book = await loadRuleBook(db(), { through: '2025-03-31', brandIds });
    for (let i = 0; i < 25; i++) {
      const ci = i < 5 ? 400 + i : (i * 397) % CREATORS; // a few with campaign terms
      const k = pairsOf(ci)[i % 2];
      const brandId = brandIds[k];
      const creatorId = creators[ci].id;
      const days = (await db().execute(sql`
        select l.campaign_id, l.placement, d.day::text as day, d.sales_cents::text as cents
        from link_daily_metrics d join tracking_links l on l.id = d.link_id
        where l.creator_id = ${creatorId}::uuid and l.brand_id = ${brandId}::uuid
      `)) as unknown as { campaign_id: string; placement: Placement; day: string; cents: string }[];
      const lines = new Map<string, { placement: Placement; rateBps: number; baseCents: number }>();
      let settling = 0;
      for (const d of days) {
        const rate = book.ratesFor({ creatorId, brandId, campaignId: d.campaign_id, day: d.day }).rates[d.placement];
        const line = lines.get(d.placement + ':' + rate) ?? { placement: d.placement, rateBps: rate, baseCents: 0 };
        line.baseCents += Number(d.cents);
        lines.set(d.placement + ':' + rate, line);
        if (d.day > '2025-03-21') settling += Number(d.cents);
      }
      const want = [...lines.values()]
        .filter((l) => l.baseCents)
        .map((l) => ({ ...l, amountCents: commissionCents(l.baseCents, l.rateBps) }))
        .sort((a, b) => PLACEMENTS.indexOf(a.placement) - PLACEMENTS.indexOf(b.placement) || b.rateBps - a.rateBps);
      const st = (await statementOf(creatorId, brandId, '2025-03'))!;
      expect(st.lines).toEqual(want);
      expect(st.settlingSalesCents).toBe(settling);
      expect(st.retainerCents).toBe(
        book.retainerFor({ creatorId, brandId, firstDay: '2025-03-01', activeCampaignIds: [campaigns[k].id] }).cents,
      );
      expect(st.totalCents).toBe(st.commissionCents + st.retainerCents);
    }
    const lonely = (await statementOf(
      creators[CREATORS + RETAINER_ONLY - 1].id,
      brandIds[(RETAINER_ONLY - 1) % BRANDS],
      '2025-03',
    ))!;
    expect(lonely).toMatchObject({ retainerCents: 50_000, commissionCents: 0, totalCents: 50_000, lines: [] });
  });

  it('approves, locks and records the payout of 4,000 statements in one go each', { timeout: 600_000 }, async () => {
    expect(brandIds).toHaveLength(BRANDS);
    const admin = await makeUser('admin');
    const cal = { today: '2025-05-01', settings: SETTINGS }; // March is final and ready to lock
    await computeMonth('2025-03', { brandIds, ...cal });
    const rows = (await db().execute(sql`
      select id from statements
      where month = '2025-03-01' and brand_id = any(${'{' + brandIds.join(',') + '}'}::uuid[]) and commission_cents > 0
      order by id
    `)) as unknown as { id: string }[];
    const ids = rows.map((r) => r.id);
    expect(ids).toHaveLength(CREATORS * 2);

    const time = async <T>(fn: () => Promise<T>): Promise<[T, number]> => {
      const t0 = Date.now();
      const r = await fn();
      return [r, Date.now() - t0];
    };
    const [approved, approveMs] = await time(() => approveStatements(admin, ids, cal));
    expect(approved.changed).toBe(ids.length);
    const [locked, lockMs] = await time(() => lockStatements(admin, ids, cal));
    expect(locked).toMatchObject({ changed: ids.length, carriedForward: 0 });
    const [paid, payMs] = await time(() =>
      markPaid(admin, { ids, paidOn: '2025-05-01', method: 'bank', reference: 'PERF-2505-B' }, cal),
    );
    expect(paid.changed).toBe(ids.length);
    expect(paid.batches).toHaveLength(1);
    console.info(
      `[money perf] ${ids.length} statements: approve ${approveMs} ms, lock ${lockMs} ms, mark paid ${payMs} ms`,
    );
    expect(lockMs).toBeLessThan(30_000);

    // one audit insert per action, one notify job per action
    const [{ n: lockRows }] = (await db().execute(
      sql`select count(*)::int as n from audit_log where action = 'statement.lock' and actor_user_id = ${admin.userId}::uuid`,
    )) as unknown as { n: number }[];
    expect(lockRows).toBe(ids.length);
    const jobs = (await db().execute(sql`
      select payload->>'event' as event, jsonb_array_length(payload->'statementIds') as n from jobs
      where kind = 'statements.notify' order by id desc limit 2
    `)) as unknown as { event: string; n: number }[];
    expect(jobs).toEqual([
      { event: 'paid', n: ids.length },
      { event: 'locked', n: ids.length },
    ]);
  });
});
