/* Which rates are in force: the creator's rule for the campaign, the creator's rule for the brand, the campaign's
   rule, the campaign's own rates, the brand's default, the platform default, each rule the latest whose
   effectiveFrom is on or before the day. And the retainer: the creator's brand rule and campaign rules in force on
   the first of the month, for the campaigns they are active on. */
import { describe, expect, it } from 'vitest';
import { activeKey, campaignHasOwnRates, pickRates, ruleInForce, RuleBook, type Rule } from '@/lib/server/money/rules';

const B = 'brand-a';
const B2 = 'brand-b';
const C = 'creator-1';
const C2 = 'creator-2';
const C3 = 'creator-3';
const rates = (manychat: number, lib: number, fb: number, growth = manychat) => ({
  manychat,
  'link-in-bio': lib,
  'facebook-bio-button': fb,
  'manychat-growth': growth,
});
let n = 0;
const rule = (p: Partial<Rule> & Pick<Rule, 'effectiveFrom'>): Rule => ({
  id: 'r' + ++n,
  brandId: null,
  campaignId: null,
  creatorId: null,
  rates: rates(0, 0, 0),
  retainerCents: 0,
  ...p,
});

const platform = rule({ effectiveFrom: '2026-01-01', rates: rates(1000, 800, 600) });
const brandOld = rule({ brandId: B, effectiveFrom: '2026-01-01', rates: rates(1100, 900, 700) });
const brandNew = rule({ brandId: B, effectiveFrom: '2026-11-15', rates: rates(1150, 950, 750) });
const ownOld = rule({
  brandId: B,
  creatorId: C,
  effectiveFrom: '2026-06-01',
  rates: rates(1200, 1000, 800),
  retainerCents: 50_000,
});
const ownNew = rule({
  brandId: B,
  creatorId: C,
  effectiveFrom: '2026-11-10',
  rates: rates(1400, 0, 900),
  retainerCents: 75_000,
});
const otherBrandOwn = rule({
  brandId: B2,
  creatorId: C2,
  effectiveFrom: '2026-01-01',
  rates: rates(2000, 2000, 2000),
  retainerCents: 9_900,
});

const campaignOwn = { id: 'camp-own', brandId: B, rates: rates(1300, 0, 0) };
const campaignFollows = { id: 'camp-follows', brandId: B, rates: null };
const campaignZero = { id: 'camp-zero', brandId: B, rates: rates(0, 0, 0) };
const campaignOtherBrand = { id: 'camp-b2', brandId: B2, rates: rates(3000, 3000, 3000) };

// campaign rules: dated campaign defaults (the admin's campaign edits), starting after July so the cases above hold
const campRuleOwn = rule({
  brandId: B,
  campaignId: campaignOwn.id,
  effectiveFrom: '2026-08-01',
  rates: rates(1600, 1200, 0),
});
const campRuleFollows = rule({
  brandId: B,
  campaignId: campaignFollows.id,
  effectiveFrom: '2026-09-15',
  rates: rates(1700, 1300, 900),
  retainerCents: 99_900, // never paid: retainers come only from creator rules
});
const campRuleOtherBrand = rule({
  brandId: B2,
  campaignId: campaignOtherBrand.id,
  effectiveFrom: '2026-01-01',
  rates: rates(4000, 4000, 4000),
});

// a creator's terms for one campaign (an invite's rates): C3 on camp-own from Jul 15, C on camp-follows from Dec 1
const ccOwn = rule({
  brandId: B,
  campaignId: campaignOwn.id,
  creatorId: C3,
  effectiveFrom: '2026-07-15',
  rates: rates(2200, 2100, 2000),
  retainerCents: 12_000,
});
const ccFollowsC = rule({
  brandId: B,
  campaignId: campaignFollows.id,
  creatorId: C,
  effectiveFrom: '2026-12-01',
  rates: rates(3300, 0, 0),
  retainerCents: 8_000,
});

const book = new RuleBook(
  // deliberately out of order: the book sorts by date
  [
    ownNew,
    ccFollowsC,
    campRuleFollows,
    brandNew,
    platform,
    campRuleOtherBrand,
    otherBrandOwn,
    ccOwn,
    ownOld,
    campRuleOwn,
    brandOld,
  ],
  [campaignOwn, campaignFollows, campaignZero, campaignOtherBrand],
);

describe('ruleInForce', () => {
  const sorted = [{ effectiveFrom: '2026-01-01' }, { effectiveFrom: '2026-06-01' }, { effectiveFrom: '2026-11-10' }];
  it('takes the latest rule on or before the day', () => {
    expect(ruleInForce(sorted, '2025-12-31')).toBeNull();
    expect(ruleInForce(sorted, '2026-01-01')).toBe(sorted[0]);
    expect(ruleInForce(sorted, '2026-05-31')).toBe(sorted[0]);
    expect(ruleInForce(sorted, '2026-06-01')).toBe(sorted[1]);
    expect(ruleInForce(sorted, '2026-11-09')).toBe(sorted[1]);
    expect(ruleInForce(sorted, '2026-11-10')).toBe(sorted[2]);
    expect(ruleInForce(sorted, '2030-01-01')).toBe(sorted[2]);
    expect(ruleInForce([], '2026-01-01')).toBeNull();
  });
});

describe('precedence', () => {
  it('the creator’s own rule wins over everything, even the campaign’s rates', () => {
    const r = book.ratesFor({ creatorId: C, brandId: B, campaignId: campaignOwn.id, day: '2026-07-01' });
    expect(r).toEqual({ source: 'creator', ruleId: ownOld.id, rates: ownOld.rates });
  });

  it('a creator rule is taken whole: its 0% for a placement doesn’t fall through', () => {
    const r = book.ratesFor({ creatorId: C, brandId: B, campaignId: campaignOwn.id, day: '2026-11-20' });
    expect(r.source).toBe('creator');
    expect(r.rates['link-in-bio']).toBe(0);
  });

  it('then the campaign’s own rates (a 0% placement included)', () => {
    const r = book.ratesFor({ creatorId: C2, brandId: B, campaignId: campaignOwn.id, day: '2026-07-01' });
    expect(r).toEqual({ source: 'campaign', ruleId: null, rates: campaignOwn.rates });
  });

  it('a campaign without rates of its own (null) follows the brand', () => {
    const r = book.ratesFor({ creatorId: C2, brandId: B, campaignId: campaignFollows.id, day: '2026-07-01' });
    expect(r).toEqual({ source: 'brand', ruleId: brandOld.id, rates: brandOld.rates });
    expect(campaignHasOwnRates(campaignFollows)).toBe(false);
    expect(campaignHasOwnRates(campaignOwn)).toBe(true);
  });

  it('a campaign set to 0% everywhere pays 0%: a set zero is a real rate', () => {
    const r = book.ratesFor({ creatorId: C2, brandId: B, campaignId: campaignZero.id, day: '2026-07-01' });
    expect(r).toEqual({ source: 'campaign', ruleId: null, rates: rates(0, 0, 0) });
    expect(campaignHasOwnRates(campaignZero)).toBe(true);
  });

  it('a campaign from another brand is ignored', () => {
    const r = book.ratesFor({ creatorId: C2, brandId: B, campaignId: campaignOtherBrand.id, day: '2026-07-01' });
    expect(r.source).toBe('brand');
  });

  it('a creator’s rule for another brand doesn’t apply here', () => {
    const r = book.ratesFor({ creatorId: C2, brandId: B, campaignId: null, day: '2026-07-01' });
    expect(r.source).toBe('brand');
    expect(book.ratesFor({ creatorId: C2, brandId: B2, campaignId: null, day: '2026-07-01' }).source).toBe('creator');
  });

  it('then the platform default, for a brand with no rule', () => {
    const r = book.ratesFor({ creatorId: C2, brandId: 'brand-z', campaignId: null, day: '2026-07-01' });
    expect(r).toEqual({ source: 'platform', ruleId: platform.id, rates: platform.rates });
  });

  it('and nothing at all before the first rule: 0%', () => {
    const r = book.ratesFor({ creatorId: C2, brandId: 'brand-z', campaignId: null, day: '2025-12-31' });
    expect(r).toEqual({ source: 'none', ruleId: null, rates: rates(0, 0, 0) });
  });

  it('pickRates is the same order with the rules already found', () => {
    const none = { creatorCampaign: null, own: null, campaignRule: null, campaign: null, brand: null, platform: null };
    expect(pickRates({ ...none, platform }).source).toBe('platform');
    expect(pickRates({ ...none, campaign: campaignFollows }).source).toBe('none');
    expect(pickRates({ ...none, campaign: campaignZero, brand: brandOld, platform }).source).toBe('campaign');
    expect(pickRates({ ...none, campaign: campaignOwn, brand: brandOld, platform }).source).toBe('campaign');
    expect(pickRates({ ...none, campaignRule: campRuleOwn, campaign: campaignOwn, brand: brandOld, platform })).toEqual(
      {
        source: 'campaign-rule',
        ruleId: campRuleOwn.id,
        rates: campRuleOwn.rates,
      },
    );
    expect(
      pickRates({ ...none, creatorCampaign: ccOwn, own: ownOld, campaignRule: campRuleOwn, platform }).source,
    ).toBe('creator-campaign');
    expect(
      pickRates({ ...none, own: ownOld, campaignRule: campRuleOwn, campaign: campaignOwn, brand: brandOld, platform })
        .source,
    ).toBe('creator');
  });
});

describe('a creator’s rule for one campaign (invite terms)', () => {
  const on = (creatorId: string, campaignId: string, day: string) =>
    book.ratesFor({ creatorId, brandId: B, campaignId, day });

  it('wins over every other level from its day, not before', () => {
    expect(on(C3, campaignOwn.id, '2026-07-14')).toEqual({
      source: 'campaign',
      ruleId: null,
      rates: campaignOwn.rates,
    });
    expect(on(C3, campaignOwn.id, '2026-07-15')).toEqual({
      source: 'creator-campaign',
      ruleId: ccOwn.id,
      rates: ccOwn.rates,
    });
    expect(on(C3, campaignOwn.id, '2026-09-01').ruleId).toBe(ccOwn.id); // over the campaign rule from Aug 1 too
  });

  it('beats the creator’s own brand rule, but only on its campaign', () => {
    expect(on(C, campaignFollows.id, '2026-11-30')).toMatchObject({ source: 'creator', ruleId: ownNew.id });
    expect(on(C, campaignFollows.id, '2026-12-01')).toMatchObject({
      source: 'creator-campaign',
      ruleId: ccFollowsC.id,
    });
    expect(on(C, campaignOwn.id, '2026-12-01')).toMatchObject({ source: 'creator', ruleId: ownNew.id });
    expect(on(C3, campaignZero.id, '2026-09-01')).toMatchObject({ source: 'campaign' });
  });

  it('only counts for links of the campaign’s own brand', () => {
    expect(
      book.ratesFor({ creatorId: C3, brandId: B2, campaignId: campaignOwn.id, day: '2026-09-01' }).source,
    ).not.toBe('creator-campaign');
  });

  it('is not the campaign headline', () => {
    expect(book.campaignRatesFor({ brandId: B, campaignId: campaignOwn.id, day: '2026-09-01' })).toEqual({
      source: 'campaign-rule',
      ruleId: campRuleOwn.id,
      rates: campRuleOwn.rates,
    });
    expect(book.campaignRatesFor({ brandId: B, campaignId: campaignFollows.id, day: '2026-07-01' }).source).toBe(
      'brand',
    );
  });
});

describe('campaign rules (dated campaign defaults)', () => {
  const on = (campaignId: string, day: string, creatorId = C2, brandId = B) =>
    book.ratesFor({ creatorId, brandId, campaignId, day });

  it('win over the campaign’s own rates from their effective day, not before', () => {
    expect(on(campaignOwn.id, '2026-07-31')).toEqual({ source: 'campaign', ruleId: null, rates: campaignOwn.rates });
    expect(on(campaignOwn.id, '2026-08-01')).toEqual({
      source: 'campaign-rule',
      ruleId: campRuleOwn.id,
      rates: campRuleOwn.rates,
    });
    expect(on(campaignOwn.id, '2026-12-31').ruleId).toBe(campRuleOwn.id);
  });

  it('win over the brand default on a campaign that follows the brand', () => {
    expect(on(campaignFollows.id, '2026-09-14')).toMatchObject({ source: 'brand', ruleId: brandOld.id });
    expect(on(campaignFollows.id, '2026-09-15')).toMatchObject({ source: 'campaign-rule', ruleId: campRuleFollows.id });
    // the brand's own change in November doesn't reach a campaign with its own rule
    expect(on(campaignFollows.id, '2026-11-20')).toMatchObject({ source: 'campaign-rule', ruleId: campRuleFollows.id });
  });

  it('lose to the creator’s own rule', () => {
    expect(on(campaignOwn.id, '2026-08-05', C)).toMatchObject({ source: 'creator', ruleId: ownOld.id });
    expect(on(campaignFollows.id, '2026-11-20', C)).toMatchObject({ source: 'creator', ruleId: ownNew.id });
  });

  it('apply only to their own campaign, and only for links of that campaign’s brand', () => {
    expect(on(campaignZero.id, '2026-10-01')).toMatchObject({ source: 'campaign', rates: rates(0, 0, 0) });
    expect(on(campaignOtherBrand.id, '2026-10-01')).toMatchObject({ source: 'brand', ruleId: brandOld.id });
    expect(on(campaignOtherBrand.id, '2026-10-01', C2, B2)).toMatchObject({
      source: 'creator',
      ruleId: otherBrandOwn.id,
    });
    expect(on(campaignOtherBrand.id, '2026-10-01', C, B2)).toMatchObject({
      source: 'campaign-rule',
      ruleId: campRuleOtherBrand.id,
    });
  });

  it('carry no retainer onto statements', () => {
    const r = book.retainerFor({
      creatorId: C2,
      brandId: B,
      firstDay: '2026-10-01',
      activeCampaignIds: [campaignFollows.id],
    });
    expect(r).toEqual({ cents: 0, parts: [] });
  });
});

describe('effective dates', () => {
  it('a rule applies from its effectiveFrom day, not the day before', () => {
    expect(book.ratesFor({ creatorId: C, brandId: B, campaignId: null, day: '2026-11-09' }).ruleId).toBe(ownOld.id);
    expect(book.ratesFor({ creatorId: C, brandId: B, campaignId: null, day: '2026-11-10' }).ruleId).toBe(ownNew.id);
  });

  it('before the creator’s first rule, the brand’s rule in force that day applies', () => {
    expect(book.ratesFor({ creatorId: C, brandId: B, campaignId: null, day: '2026-05-31' }).ruleId).toBe(brandOld.id);
  });

  it('a brand default changing mid-month splits the month', () => {
    expect(book.ratesFor({ creatorId: C2, brandId: B, campaignId: null, day: '2026-11-14' }).ruleId).toBe(brandOld.id);
    expect(book.ratesFor({ creatorId: C2, brandId: B, campaignId: null, day: '2026-11-15' }).ruleId).toBe(brandNew.id);
  });

  it('a future rule is ignored until its day', () => {
    const future = new RuleBook([
      brandOld,
      rule({ brandId: B, effectiveFrom: '2027-01-01', rates: rates(5000, 5000, 5000) }),
    ]);
    expect(future.ratesFor({ creatorId: C, brandId: B, campaignId: null, day: '2026-12-31' }).ruleId).toBe(brandOld.id);
  });
});

describe('retainers', () => {
  const retainer = (creatorId: string, firstDay: string, active: string[]) =>
    book.retainerFor({ creatorId, brandId: B, firstDay, activeCampaignIds: active });

  it('comes from the creator’s brand rule in force on the first of the month, when they are active', () => {
    // ownNew starts Nov 10, so November still pays ownOld's retainer; December pays ownNew's
    expect(retainer(C, '2026-11-01', [campaignOwn.id])).toEqual({
      cents: 50_000,
      parts: [{ ruleId: ownOld.id, campaignId: null, cents: 50_000 }],
    });
    expect(retainer(C, '2026-12-01', [campaignOwn.id]).cents).toBe(75_000);
  });

  it('is nothing in a month the creator isn’t active on any of the brand’s campaigns', () => {
    expect(retainer(C, '2026-11-01', [])).toEqual({ cents: 0, parts: [] });
  });

  it('adds each campaign rule’s retainer for the campaigns they are active on', () => {
    expect(retainer(C, '2026-12-01', [campaignOwn.id, campaignFollows.id])).toEqual({
      cents: 75_000 + 8_000,
      parts: [
        { ruleId: ownNew.id, campaignId: null, cents: 75_000 },
        { ruleId: ccFollowsC.id, campaignId: campaignFollows.id, cents: 8_000 },
      ],
    });
    expect(retainer(C, '2026-12-01', [campaignOwn.id]).cents).toBe(75_000); // not active on camp-follows
    expect(retainer(C3, '2026-08-01', [campaignOwn.id])).toEqual({
      cents: 12_000,
      parts: [{ ruleId: ccOwn.id, campaignId: campaignOwn.id, cents: 12_000 }],
    });
    expect(retainer(C3, '2026-07-01', [campaignOwn.id]).cents).toBe(0); // ccOwn starts Jul 15
  });

  it('ignores brand and platform rule retainers', () => {
    const withBrandRetainer = new RuleBook([rule({ brandId: B, effectiveFrom: '2026-01-01', retainerCents: 99_900 })]);
    expect(
      withBrandRetainer.retainerFor({ creatorId: C, brandId: B, firstDay: '2026-11-01', activeCampaignIds: ['x'] }),
    ).toEqual({ cents: 0, parts: [] });
    expect(retainer(C, '2026-05-01', [campaignOwn.id]).cents).toBe(0);
  });

  it('lists every active creator and brand with a retainer that month', () => {
    const active = new Map([
      [activeKey(C, B), [campaignOwn.id]],
      [activeKey(C2, B2), [campaignOtherBrand.id]],
      [activeKey(C2, B), [campaignOwn.id]], // active, but no retainer
    ]);
    const list = book.retainers('2026-11-01', active);
    expect(list).toHaveLength(2);
    expect(list).toContainEqual({ creatorId: C, brandId: B, cents: 50_000 });
    expect(list).toContainEqual({ creatorId: C2, brandId: B2, cents: 9_900 });
    expect(book.retainers('2026-11-01', new Map())).toEqual([]);
  });
});
