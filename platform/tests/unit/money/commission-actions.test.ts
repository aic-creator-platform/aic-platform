/* Saving commission rules through the admin action (lib/actions/admin.ts saveCommissionRule), with the fields the
   commission rules screen sends: a creator's rates and retainer, and a campaign or brand default. The session is
   stood in for, since actions need a request. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as s from '@/db/schema';
import { db } from '@/lib/server/db';
import type { Viewer } from '@/lib/server/viewer';
import { hasDb } from '../support/db';
import { closeDb, makeUser, makeWorld, type World } from './fixtures';

const session = vi.hoisted(() => ({ viewer: null as Viewer | null }));

vi.mock('@/lib/server/viewer', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/server/viewer')>();
  return {
    ...mod,
    requireActor: vi.fn(async (...roles: string[]) => {
      if (!session.viewer) throw new mod.ActionError('Your session has ended. Sign in again.', 'unauthenticated');
      if (roles.length && !roles.includes(session.viewer.role))
        throw new mod.ActionError("You don't have access to that.", 'forbidden');
      return session.viewer;
    }),
    clientIp: vi.fn(async () => '198.51.100.7'),
  };
});

const { saveCommissionRule } = await import('@/lib/actions/admin');

describe.skipIf(!hasDb)('saving commission rules', () => {
  let w: World;
  const today = new Date().toISOString().slice(0, 10);
  afterAll(closeDb);

  beforeAll(async () => {
    session.viewer = await makeUser('admin');
    w = await makeWorld({ creators: 1 });
  });

  const creatorRule = async () =>
    (
      await db()
        .select()
        .from(s.commissionRules)
        .where(
          and(
            eq(s.commissionRules.creatorId, w.creators[0].id),
            eq(s.commissionRules.campaignId, w.campaignId),
            eq(s.commissionRules.effectiveFrom, today),
          ),
        )
    )[0];

  /** the fields the screen sends for one creator (CommissionRules.tsx save()) */
  const creatorFields = (rates: [string, string, string], retainer: string) => ({
    target: 'creator',
    brand_id: w.brandId,
    creator_id: w.creators[0].id,
    campaign_id: w.campaignId,
    rate_manychat: rates[0],
    rate_link_in_bio: rates[1],
    rate_facebook_bio_button: rates[2],
    retainer,
    effective_from: today,
  });

  it('saves a creator’s retainer with their rates', async () => {
    const r = await saveCommissionRule(creatorFields(['10', '8', '6'], '500.00'));
    expect(r).toEqual({ ok: true, until: null });
    expect(await creatorRule()).toMatchObject({ retainerCents: 50_000, rateManychatBps: 1000 });
  });

  it('saves a retainer typed with a dollar sign and commas', async () => {
    expect(await saveCommissionRule(creatorFields(['10', '8', '6'], '$1,250'))).toMatchObject({ ok: true });
    expect((await creatorRule()).retainerCents).toBe(125_000);
  });

  it('saves rates that start in the future (it failed with “not a day range”)', async () => {
    const next = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
    const f = { ...creatorFields(['150', '150', '150'], '0'), effective_from: next };
    expect(await saveCommissionRule(f)).toEqual({ ok: true, until: null });
    // and today's rates say until when they hold
    expect(await saveCommissionRule(creatorFields(['12', '8', '6'], '0'))).toEqual({ ok: true, until: next });
  });
});
