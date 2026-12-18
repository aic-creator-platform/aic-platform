/* AIC Creator Platform: commission rules: every creator for the picker (one entry per creator and
   campaign they're on: rates are per campaign), the default rates per brand and per campaign, each creator's own rates per brand, and the change
   history (from the audit log). Admins only. Rules are effective-dated rows in commission_rules; the newest row of
   each scope is what the screen shows and edits, and saving adds a row from the chosen date (lib/server/commissions). */
import { sql } from 'drizzle-orm';
import { db } from '@/lib/server/db';
import { ago, longDate } from '@/lib/server/display';
import { requireActor } from '@/lib/server/viewer';

export interface Rates {
  mc: number;
  /** ManyChat growth */
  mcg: number;
  lib: number;
  fb: number;
  /** monthly retainer, dollars */
  ret: number;
}

export interface CommissionCreator {
  /** creator id and campaign id: a creator's rates are per campaign */
  key: string;
  creatorId: string;
  brandId: string;
  campaignId: string;
  name: string;
  handle: string;
  brand: string;
  campaign: string;
}

export interface CommissionDefault {
  /** "brand" rows apply to every campaign of the brand without its own row */
  kind: 'brand' | 'campaign';
  brandId: string;
  campaignId?: string;
  brand: string;
  campaign?: string;
  rates: Rates;
  effectiveFrom: string;
  /** nothing set yet: a brand pays 0% until it is, a campaign follows its brand */
  unset?: boolean;
}

export interface CommissionOverride {
  key: string;
  creator: string;
  rates: Rates;
  effectiveFrom: string;
}

export interface CommissionChange {
  when: string;
  who: string;
  /** a creator's name, or "Winter glow default" */
  subject: string;
  field: string;
  from: string;
  to: string;
  effectiveFrom: string;
}

export interface CommissionSetup {
  creators: CommissionCreator[];
  defaults: CommissionDefault[];
  overrides: CommissionOverride[];
  history: CommissionChange[];
}

type RuleRow = { mc: number; mcg: number; lib: number; fb: number; ret: number; effective_from: string };
const ratesOf = (r: { mc: number; mcg: number; lib: number; fb: number; ret?: number }): Rates => ({
  mc: r.mc / 100,
  mcg: r.mcg / 100,
  lib: r.lib / 100,
  fb: r.fb / 100,
  ret: (r.ret ?? 0) / 100,
});

export async function getCommissionSetup(): Promise<CommissionSetup> {
  await requireActor('admin');
  const d = db();
  const [creators, brandRules, campaignRows, creatorRules, history, allBrands] = await Promise.all([
    d.execute(sql`
      select cr.id as creator_id, ca.brand_id, ca.id as campaign_id,
        cr.name, coalesce(cr.handle, '') as handle, b.name as brand, ca.name as campaign
      from campaign_creators cc
      join creators cr on cr.id = cc.creator_id
      join campaigns ca on ca.id = cc.campaign_id
      join brands b on b.id = ca.brand_id
      where cc.status in ('active', 'invited') and cr.status <> 'inactive' and ca.status <> 'archived'`),
    d.execute(sql`
      select distinct on (r.brand_id) r.brand_id, b.name as brand, r.rate_manychat_bps as mc,
        r.rate_manychat_growth_bps as mcg, r.rate_link_in_bio_bps as lib, r.rate_fb_bio_bps as fb,
        r.retainer_cents as ret, r.effective_from
      from commission_rules r join brands b on b.id = r.brand_id
      where r.creator_id is null and r.campaign_id is null
      order by r.brand_id, r.effective_from desc`),
    d.execute(sql`
      select c.id as campaign_id, c.brand_id, b.name as brand, c.name as campaign, c.starts_on,
        c.rate_manychat_bps, c.rate_manychat_growth_bps, c.rate_link_in_bio_bps, c.rate_fb_bio_bps,
        cr.rate_manychat_bps as rule_mc, cr.rate_manychat_growth_bps as rule_mcg, cr.rate_link_in_bio_bps as rule_lib,
        cr.rate_fb_bio_bps as rule_fb, cr.effective_from as rule_from
      from campaigns c join brands b on b.id = c.brand_id
      -- the campaign's own default: a creator's rule on the campaign (an invite writes one) isn't it
      left join lateral (
        select * from commission_rules r where r.campaign_id = c.id and r.creator_id is null
        order by r.effective_from desc limit 1
      ) cr on true
      where c.status <> 'archived'`),
    d.execute(sql`
      select distinct on (r.creator_id, r.brand_id, r.campaign_id) r.creator_id, r.brand_id, r.campaign_id, cr.name,
        r.rate_manychat_bps as mc, r.rate_manychat_growth_bps as mcg, r.rate_link_in_bio_bps as lib,
        r.rate_fb_bio_bps as fb, r.retainer_cents as ret, r.effective_from
      from commission_rules r join creators cr on cr.id = r.creator_id
      where r.creator_id is not null
      order by r.creator_id, r.brand_id, r.campaign_id, r.effective_from desc`),
    d.execute(sql`
      select a.at, a.after, coalesce(u.name, 'AIC') as who
      from audit_log a left join users u on u.id = a.actor_user_id
      where a.action = 'commission_rule.save'
      order by a.at desc limit 200`),
    d.execute(sql`select id, name from brands where archived_at is null`),
  ]);

  const defaults: CommissionDefault[] = [];
  for (const r of brandRules as unknown as (RuleRow & { brand_id: string; brand: string })[])
    defaults.push({
      kind: 'brand',
      brandId: r.brand_id,
      brand: r.brand,
      rates: ratesOf({ ...r, ret: 0 }),
      effectiveFrom: longDate(r.effective_from),
    });
  const none: Rates = { mc: 0, mcg: 0, lib: 0, fb: 0, ret: 0 };
  for (const b of allBrands as unknown as { id: string; name: string }[])
    if (!defaults.some((x) => x.brandId === b.id))
      defaults.push({ kind: 'brand', brandId: b.id, brand: b.name, rates: none, effectiveFrom: '', unset: true });
  for (const c of campaignRows as unknown as {
    campaign_id: string;
    brand_id: string;
    brand: string;
    campaign: string;
    starts_on: string;
    rate_manychat_bps: number | null;
    rate_manychat_growth_bps: number | null;
    rate_link_in_bio_bps: number | null;
    rate_fb_bio_bps: number | null;
    rule_mc: number | null;
    rule_mcg: number | null;
    rule_lib: number | null;
    rule_fb: number | null;
    rule_from: string | null;
  }[]) {
    if (c.rule_from !== null)
      defaults.push({
        kind: 'campaign',
        brandId: c.brand_id,
        campaignId: c.campaign_id,
        brand: c.brand,
        campaign: c.campaign,
        rates: ratesOf({ mc: c.rule_mc!, mcg: c.rule_mcg!, lib: c.rule_lib!, fb: c.rule_fb! }),
        effectiveFrom: longDate(c.rule_from),
      });
    else if (c.rate_manychat_bps !== null)
      defaults.push({
        kind: 'campaign',
        brandId: c.brand_id,
        campaignId: c.campaign_id,
        brand: c.brand,
        campaign: c.campaign,
        rates: ratesOf({
          mc: c.rate_manychat_bps,
          mcg: c.rate_manychat_growth_bps!,
          lib: c.rate_link_in_bio_bps!,
          fb: c.rate_fb_bio_bps!,
        }),
        effectiveFrom: longDate(c.starts_on),
      });
    // neither a rule nor rates of its own: it follows its brand until someone sets some
    else
      defaults.push({
        kind: 'campaign',
        brandId: c.brand_id,
        campaignId: c.campaign_id,
        brand: c.brand,
        campaign: c.campaign,
        rates: none,
        effectiveFrom: '',
        unset: true,
      });
  }
  defaults.sort((a, b) => a.brand.localeCompare(b.brand) || (a.campaign ?? '').localeCompare(b.campaign ?? ''));

  type CreatorRow = {
    creator_id: string;
    brand_id: string;
    campaign_id: string;
    name: string;
    handle: string;
    brand: string;
    campaign: string;
  };
  type OwnRule = RuleRow & { creator_id: string; brand_id: string; campaign_id: string | null; name: string };
  const entries = (creators as unknown as CreatorRow[])
    .map((c) => ({
      key: c.creator_id + ':' + c.campaign_id,
      creatorId: c.creator_id,
      brandId: c.brand_id,
      campaignId: c.campaign_id,
      name: c.name,
      handle: c.handle,
      brand: c.brand,
      campaign: c.campaign,
    }))
    .sort(
      (a, b) => a.name.localeCompare(b.name) || a.brand.localeCompare(b.brand) || a.campaign.localeCompare(b.campaign),
    );
  // a creator's own rates on a campaign: their rule for that campaign, else their older rule for the whole brand
  const own = new Map<string, OwnRule>();
  for (const r of creatorRules as unknown as OwnRule[])
    own.set(r.creator_id + ':' + (r.campaign_id ?? 'brand:' + r.brand_id), r);
  const overrides: CommissionOverride[] = [];
  for (const e of entries) {
    const r = own.get(e.creatorId + ':' + e.campaignId) ?? own.get(e.creatorId + ':brand:' + e.brandId);
    if (r)
      overrides.push({ key: e.key, creator: e.name, rates: ratesOf(r), effectiveFrom: longDate(r.effective_from) });
  }
  return {
    creators: entries,
    defaults,
    overrides,
    history: (
      history as unknown as {
        at: Date;
        who: string;
        after: { subject?: string; effectiveFrom?: string; changes?: { field: string; from: string; to: string }[] };
      }[]
    ).flatMap((h) =>
      (h.after?.changes ?? []).map((c) => ({
        when: ago(new Date(h.at)),
        who: h.who,
        subject: h.after?.subject ?? '',
        field: c.field,
        from: c.from,
        to: c.to,
        effectiveFrom: h.after?.effectiveFrom ? longDate(h.after.effectiveFrom) : '',
      })),
    ),
  };
}
