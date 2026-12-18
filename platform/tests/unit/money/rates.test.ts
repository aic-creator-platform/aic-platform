/* The rates the screens show (lib/server/rates.ts): the campaign headline and one creator's rates on a campaign,
   today, from the same rule book the statements use. */
import { afterAll, describe, expect, it } from 'vitest';
import { campaignRates, creatorCampaignRates } from '@/lib/server/rates';
import { hasDb } from '../support/db';
import { addCampaign, campaignRule, closeDb, creatorCampaignRule, creatorRule, makeWorld } from './fixtures';

const pct = (mc: number, lib: number, fb: number, growth = mc) => ({
  manychat: mc,
  'link-in-bio': lib,
  'facebook-bio-button': fb,
  'manychat-growth': growth,
});

describe.skipIf(!hasDb)('rates shown on screens', () => {
  afterAll(closeDb);

  it('shows a campaign’s headline: its dated rule, else its own rates, else the brand’s default', async () => {
    const w = await makeWorld({ creators: 2 }); // brand default 10% / 8% / 6%, campaign follows the brand
    expect(await campaignRates(w.campaignId)).toEqual(pct(10, 8, 6));
    const own = await addCampaign(w.brandId, { rates: [1500, 0, 700] });
    expect(await campaignRates(own)).toEqual(pct(15, 0, 7));
    await campaignRule(w.brandId, w.campaignId, '2020-06-01', [1250, 900, 0]);
    expect(await campaignRates(w.campaignId)).toEqual(pct(12.5, 9, 0));
    await campaignRule(w.brandId, w.campaignId, '2099-01-01', [5000, 5000, 5000]); // not today's
    expect(await campaignRates(w.campaignId)).toEqual(pct(12.5, 9, 0));
  });

  it('shows one creator their own terms for the campaign, then their brand rule, then the headline', async () => {
    const w = await makeWorld({ creators: 3 });
    const [a, b, c] = w.creators;
    await creatorCampaignRule(w.brandId, w.campaignId, a.id, '2020-07-01', [2000, 2000, 2000]);
    await creatorRule(w.brandId, b.id, '2020-07-01', [1100, 1100, 1100]);
    expect(await creatorCampaignRates(a.id, w.campaignId)).toEqual(pct(20, 20, 20));
    expect(await creatorCampaignRates(b.id, w.campaignId)).toEqual(pct(11, 11, 11));
    expect(await creatorCampaignRates(c.id, w.campaignId)).toEqual(pct(10, 8, 6));
    // a creator's terms never change the campaign's headline
    expect(await campaignRates(w.campaignId)).toEqual(pct(10, 8, 6));
  });

  it('is 0% for a campaign that doesn’t exist (no made-up default)', async () => {
    expect(await campaignRates(crypto.randomUUID())).toEqual(pct(0, 0, 0));
    expect(await campaignRates('not-an-id')).toEqual(pct(0, 0, 0));
    expect(await creatorCampaignRates('nope', crypto.randomUUID())).toEqual(pct(0, 0, 0));
  });
});
