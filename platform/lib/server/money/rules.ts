/* AIC Creator Platform: which commission rates and retainer are in force.

   For a link's sales on a day, the most specific terms win (each rule: the latest whose effectiveFrom is on or
   before the day):
     1. the creator's rule for that one campaign (brand + campaign + creator): the terms of a campaign invite
     2. the creator's own rule for the link's brand (brand + creator)
     3. the campaign's rule (brand + campaign): campaign default edits are saved as these, with a date, so editing a
        campaign never changes days before it
     4. the campaign's own rate columns, its rates from creation (all three set; all three null means it follows
        the brand's rules, and a campaign set to 0% pays 0%)
     5. the brand's default rule (brand only)
     6. the platform default rule (no brand)
     7. nothing: 0%, and the statement line shows it by its rate
   A rule is taken whole: a creator rule with 0% for one placement pays 0% there, it doesn't fall through.

   Retainers are paid only for months the creator is active on the brand's campaigns. A statement's
   retainer is the creator's brand rule retainer (level 2, in force on the 1st) when they are active on at least one
   of the brand's campaigns that month, plus each creator + campaign rule's retainer (level 1, in force on the 1st)
   for the campaigns they are active on. Campaign, brand and platform rules carry no retainer onto statements.

   pickRates() is the order above and is the only place it is written down. RuleBook holds the loaded rules and
   answers "which rule on this day" in memory; the statement run asks the database the same question for many days
   at once (lib/server/money/statements.ts, rule periods) and then calls pickRates() with the rules it found. */
import 'server-only';
import { and, asc, inArray, isNull, lte, or } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import { campaigns, commissionRules, PLACEMENTS } from '@/db/schema';

export type Placement = (typeof PLACEMENTS)[number];
export type Rates = Record<Placement, number>;

export interface Rule {
  id: string;
  /** null: the platform default */
  brandId: string | null;
  /** set: the rule is for one campaign (with its brand; with a creator too for a creator's campaign terms) */
  campaignId: string | null;
  /** set: the rule is one creator's (with its brand, and maybe one campaign) */
  creatorId: string | null;
  effectiveFrom: string;
  rates: Rates;
  retainerCents: number;
}

export interface CampaignTerms {
  id: string;
  brandId: string;
  /** null: the campaign follows the brand's rules */
  rates: Rates | null;
}

export type RateSource = 'creator-campaign' | 'creator' | 'campaign-rule' | 'campaign' | 'brand' | 'platform' | 'none';

export interface RatesInForce {
  source: RateSource;
  /** the rule the rates came from (null for a campaign's own columns and for none) */
  ruleId: string | null;
  rates: Rates;
}

/** the rules found in force on a day, one per level (any may be missing) */
export interface FoundTerms {
  creatorCampaign: Rule | null;
  own: Rule | null;
  campaignRule: Rule | null;
  campaign: CampaignTerms | null;
  brand: Rule | null;
  platform: Rule | null;
}

export const NO_RATES: Readonly<Rates> = Object.freeze({
  manychat: 0,
  'link-in-bio': 0,
  'facebook-bio-button': 0,
  'manychat-growth': 0,
});

/** a campaign follows its brand's rules unless its rates are set (the database keeps all three set or none) */
export function campaignHasOwnRates(c: Pick<CampaignTerms, 'rates'>): c is { rates: Rates } {
  return c.rates !== null;
}

/** The precedence, given the rules already found in force on a day. */
export function pickRates(found: FoundTerms): RatesInForce {
  const rule = (source: RateSource, r: Rule): RatesInForce => ({ source, ruleId: r.id, rates: r.rates });
  if (found.creatorCampaign) return rule('creator-campaign', found.creatorCampaign);
  if (found.own) return rule('creator', found.own);
  if (found.campaignRule) return rule('campaign-rule', found.campaignRule);
  if (found.campaign?.rates) return { source: 'campaign', ruleId: null, rates: found.campaign.rates };
  if (found.brand) return rule('brand', found.brand);
  if (found.platform) return rule('platform', found.platform);
  return { source: 'none', ruleId: null, rates: NO_RATES };
}

/** the rule in force on `day` from rules sorted by effectiveFrom, oldest first: the latest on or before it */
export function ruleInForce<R extends Pick<Rule, 'effectiveFrom'>>(sorted: readonly R[], day: string): R | null {
  let lo = 0;
  let hi = sorted.length - 1;
  let found: R | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid].effectiveFrom <= day) {
      found = sorted[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** the key of a creator and brand in the active-campaigns map: "creatorId|brandId" */
export const activeKey = (creatorId: string, brandId: string) => creatorId + '|' + brandId;

/** the campaigns each creator is active on in a month, by activeKey(creator, brand) */
export type ActiveCampaigns = ReadonlyMap<string, readonly string[]>;

export interface RetainerPart {
  ruleId: string;
  /** null: the creator's brand rule; set: their rule for this campaign */
  campaignId: string | null;
  cents: number;
}

function pushTo<K>(map: Map<K, Rule[]>, key: K, rule: Rule) {
  const list = map.get(key);
  if (list) list.push(rule);
  else map.set(key, [rule]);
}

const byDate = (a: Rule, b: Rule) =>
  a.effectiveFrom < b.effectiveFrom ? -1 : a.effectiveFrom > b.effectiveFrom ? 1 : 0;

/** the latest rule on or before the day, only when it belongs to the brand asked about */
function inForceFor(list: readonly Rule[] | undefined, day: string, brandId: string): Rule | null {
  const r = list ? ruleInForce(list, day) : null;
  return r && r.brandId === brandId ? r : null;
}

export class RuleBook {
  /** "campaignId|creatorId" */
  private readonly creatorCampaignRules = new Map<string, Rule[]>();
  /** "brandId|creatorId" */
  private readonly creatorRules = new Map<string, Rule[]>();
  /** campaignId */
  private readonly campaignRules = new Map<string, Rule[]>();
  /** brandId */
  private readonly brandRules = new Map<string, Rule[]>();
  private readonly platformRules: Rule[] = [];
  private readonly rulesById = new Map<string, Rule>();
  private readonly campaignTerms = new Map<string, CampaignTerms>();

  constructor(rules: readonly Rule[], campaignList: readonly CampaignTerms[] = []) {
    for (const r of rules) {
      this.rulesById.set(r.id, r);
      if (r.brandId && r.campaignId && r.creatorId)
        pushTo(this.creatorCampaignRules, r.campaignId + '|' + r.creatorId, r);
      else if (r.brandId && r.creatorId) pushTo(this.creatorRules, r.brandId + '|' + r.creatorId, r);
      else if (r.brandId && r.campaignId) pushTo(this.campaignRules, r.campaignId, r);
      else if (r.brandId) pushTo(this.brandRules, r.brandId, r);
      else if (!r.campaignId && !r.creatorId) this.platformRules.push(r);
      // any other shape is refused by the database (commission_rules_scope, commission_rules_campaign_scope)
    }
    for (const map of [this.creatorCampaignRules, this.creatorRules, this.campaignRules, this.brandRules]) {
      for (const list of map.values()) list.sort(byDate);
    }
    this.platformRules.sort(byDate);
    for (const c of campaignList) this.campaignTerms.set(c.id, c);
  }

  rule(id: string | null | undefined): Rule | null {
    return (id && this.rulesById.get(id)) || null;
  }

  /** a campaign's terms, only when it belongs to the brand asked about */
  campaign(id: string | null | undefined, brandId: string): CampaignTerms | null {
    const c = id ? this.campaignTerms.get(id) : undefined;
    return c && c.brandId === brandId ? c : null;
  }

  /** every level in force for a link (its creator, brand and campaign) on a day */
  found(q: { creatorId: string | null; brandId: string; campaignId: string | null; day: string }): FoundTerms {
    const { creatorId, brandId, campaignId, day } = q;
    return {
      creatorCampaign:
        creatorId && campaignId
          ? inForceFor(this.creatorCampaignRules.get(campaignId + '|' + creatorId), day, brandId)
          : null,
      own: creatorId ? inForceFor(this.creatorRules.get(brandId + '|' + creatorId), day, brandId) : null,
      campaignRule: campaignId ? inForceFor(this.campaignRules.get(campaignId), day, brandId) : null,
      campaign: this.campaign(campaignId, brandId),
      brand: inForceFor(this.brandRules.get(brandId), day, brandId),
      platform: ruleInForce(this.platformRules, day),
    };
  }

  /** the rates in force for a link (its creator, brand and campaign) on a day */
  ratesFor(q: { creatorId: string; brandId: string; campaignId: string | null; day: string }): RatesInForce {
    return pickRates(this.found(q));
  }

  /** a campaign's headline rates on a day, before any creator's own terms: levels 3 to 7 */
  campaignRatesFor(q: { brandId: string; campaignId: string; day: string }): RatesInForce {
    return pickRates({ ...this.found({ ...q, creatorId: null }), creatorCampaign: null, own: null });
  }

  /** The creator's retainer from a brand for the month starting `firstDay`, given the brand's campaigns they are
      active on that month: their brand rule's retainer (when active on any), plus each campaign rule's. */
  retainerFor(q: { creatorId: string; brandId: string; firstDay: string; activeCampaignIds: readonly string[] }): {
    cents: number;
    parts: RetainerPart[];
  } {
    const parts: RetainerPart[] = [];
    if (q.activeCampaignIds.length) {
      const own = inForceFor(this.creatorRules.get(q.brandId + '|' + q.creatorId), q.firstDay, q.brandId);
      if (own && own.retainerCents > 0) parts.push({ ruleId: own.id, campaignId: null, cents: own.retainerCents });
      for (const campaignId of [...new Set(q.activeCampaignIds)].sort()) {
        const r = inForceFor(this.creatorCampaignRules.get(campaignId + '|' + q.creatorId), q.firstDay, q.brandId);
        if (r && r.retainerCents > 0) parts.push({ ruleId: r.id, campaignId, cents: r.retainerCents });
      }
    }
    return { cents: parts.reduce((s, p) => s + p.cents, 0), parts };
  }

  /** every creator and brand with a retainer above zero for the month starting `firstDay` */
  retainers(firstDay: string, active: ActiveCampaigns): { creatorId: string; brandId: string; cents: number }[] {
    const out: { creatorId: string; brandId: string; cents: number }[] = [];
    for (const [key, activeCampaignIds] of active) {
      const [creatorId, brandId] = key.split('|');
      const { cents } = this.retainerFor({ creatorId, brandId, firstDay, activeCampaignIds });
      if (cents > 0) out.push({ creatorId, brandId, cents });
    }
    return out;
  }
}

/** The rules that can be in force up to `through` for the given brands (all brands when brandIds is left out),
    the platform defaults, and those brands' campaigns. */
export async function loadRuleBook(q: Db | Tx, opts: { through: string; brandIds?: string[] }): Promise<RuleBook> {
  const scoped = opts.brandIds !== undefined;
  const brandIds = opts.brandIds ?? [];
  const ruleRows = await q
    .select({
      id: commissionRules.id,
      brandId: commissionRules.brandId,
      campaignId: commissionRules.campaignId,
      creatorId: commissionRules.creatorId,
      effectiveFrom: commissionRules.effectiveFrom,
      manychat: commissionRules.rateManychatBps,
      linkInBio: commissionRules.rateLinkInBioBps,
      fbBio: commissionRules.rateFbBioBps,
      growth: commissionRules.rateManychatGrowthBps,
      retainerCents: commissionRules.retainerCents,
    })
    .from(commissionRules)
    .where(
      and(
        lte(commissionRules.effectiveFrom, opts.through),
        !scoped
          ? undefined
          : brandIds.length
            ? or(isNull(commissionRules.brandId), inArray(commissionRules.brandId, brandIds))
            : isNull(commissionRules.brandId),
      ),
    )
    .orderBy(asc(commissionRules.effectiveFrom));
  const campaignRows =
    scoped && !brandIds.length
      ? []
      : await q
          .select({
            id: campaigns.id,
            brandId: campaigns.brandId,
            manychat: campaigns.rateManychatBps,
            linkInBio: campaigns.rateLinkInBioBps,
            fbBio: campaigns.rateFbBioBps,
            growth: campaigns.rateManychatGrowthBps,
          })
          .from(campaigns)
          .where(scoped ? inArray(campaigns.brandId, brandIds) : undefined);
  const rates = (r: { manychat: number; linkInBio: number; fbBio: number; growth: number }): Rates => ({
    manychat: r.manychat,
    'link-in-bio': r.linkInBio,
    'facebook-bio-button': r.fbBio,
    'manychat-growth': r.growth,
  });
  // all three set or all three null (campaigns_rates_all_or_none); one missing is read as following the brand
  const campaignRates = (c: {
    manychat: number | null;
    linkInBio: number | null;
    fbBio: number | null;
    growth: number | null;
  }) =>
    c.manychat === null || c.linkInBio === null || c.fbBio === null || c.growth === null
      ? null
      : rates({ manychat: c.manychat, linkInBio: c.linkInBio, fbBio: c.fbBio, growth: c.growth });
  return new RuleBook(
    ruleRows.map((r) => ({
      id: r.id,
      brandId: r.brandId,
      campaignId: r.campaignId,
      creatorId: r.creatorId,
      effectiveFrom: r.effectiveFrom,
      rates: rates(r),
      retainerCents: r.retainerCents,
    })),
    campaignRows.map((c) => ({ id: c.id, brandId: c.brandId, rates: campaignRates(c) })),
  );
}
