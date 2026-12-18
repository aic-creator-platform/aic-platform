/* AIC Creator Platform: saving commission rules. One save writes one rule from an effective date, at one
   of three levels: a creator's rates for one campaign (rates are per campaign), a campaign's default,
   or a brand's default. Admins only. The audit row
   lists each field that changed against the rule in force at that date, which is what the history shows. The
   brand's open statements are recomputed (the money slice queues it), so new rates reach the figures.
   A rule saved from a past date takes over from any later one up to today (an invite writes one dated the day it was
   sent, which would otherwise quietly win from that day on). One set for a future date stays, and the answer says
   until when the new rates hold. */
import 'server-only';
import { and, asc, desc, eq, gt, inArray, isNull, lte } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { brands, campaignCreators, campaigns, commissionRules, creators } from '@/db/schema';
import { audit } from './audit';
import { db } from './db';
import { queueStatementRecompute } from './money/jobs';
import { ActionError, type Viewer } from './viewer';

export interface RuleInput {
  target: 'creator' | 'brand' | 'campaign';
  brandId: string;
  campaignId?: string;
  creatorId?: string;
  /** basis points */
  manychat: number;
  linkInBio: number;
  fbBio: number;
  growth: number;
  retainerCents: number;
  effectiveFrom: string;
}

type Row = typeof commissionRules.$inferSelect;
const pct = (bps: number) => bps / 100 + '%';
const usd = (c: number) => '$' + (c / 100).toFixed(2);

const sameScope = (v: RuleInput) =>
  and(
    eq(commissionRules.brandId, v.brandId),
    v.target === 'brand' ? isNull(commissionRules.campaignId) : eq(commissionRules.campaignId, v.campaignId!),
    v.target === 'creator' ? eq(commissionRules.creatorId, v.creatorId!) : isNull(commissionRules.creatorId),
  );

/** the rule this one replaces: the same scope's latest rule on or before the date */
async function previous(tx: Tx, v: RuleInput): Promise<Row | null> {
  const [r] = await tx
    .select()
    .from(commissionRules)
    .where(and(sameScope(v), lte(commissionRules.effectiveFrom, v.effectiveFrom)))
    .orderBy(desc(commissionRules.effectiveFrom))
    .limit(1);
  return r ?? null;
}

export async function saveRule(
  actor: Viewer,
  v: RuleInput,
  today = new Date().toISOString().slice(0, 10),
): Promise<{ subject: string; until: string | null }> {
  if (actor.role !== 'admin') throw new ActionError('Only the AIC team can change commission rules.', 'forbidden');
  if (v.target !== 'brand' && !v.campaignId) throw new ActionError('Choose the campaign.');
  return db().transaction(async (tx) => {
    const [brand] = await tx.select({ name: brands.name }).from(brands).where(eq(brands.id, v.brandId)).limit(1);
    if (!brand) throw new ActionError('That brand no longer exists.', 'not-found');
    let subject = brand.name + ' default';
    if (v.target !== 'brand') {
      const [c] = await tx
        .select({ name: campaigns.name, brandId: campaigns.brandId })
        .from(campaigns)
        .where(eq(campaigns.id, v.campaignId ?? '00000000-0000-0000-0000-000000000000'))
        .limit(1);
      if (!c || c.brandId !== v.brandId) throw new ActionError('That campaign isn’t one of this brand’s.', 'not-found');
      if (v.target === 'campaign') subject = c.name + ' default';
    }
    if (v.target === 'creator') {
      const [c] = await tx
        .select({ name: creators.name })
        .from(creators)
        .innerJoin(campaignCreators, eq(campaignCreators.creatorId, creators.id))
        .innerJoin(campaigns, eq(campaigns.id, campaignCreators.campaignId))
        .where(
          and(
            eq(creators.id, v.creatorId ?? '00000000-0000-0000-0000-000000000000'),
            eq(campaignCreators.campaignId, v.campaignId!),
          ),
        )
        .limit(1);
      if (!c) throw new ActionError('That creator isn’t on this campaign.', 'not-found');
      subject = c.name;
    }
    if (v.target !== 'creator' && v.retainerCents > 0)
      throw new ActionError('Retainers are set per creator, not on a default.');

    const before = await previous(tx, v);
    const values = {
      brandId: v.brandId,
      campaignId: v.target === 'brand' ? null : v.campaignId!,
      creatorId: v.target === 'creator' ? v.creatorId! : null,
      effectiveFrom: v.effectiveFrom,
      rateManychatBps: v.manychat,
      rateLinkInBioBps: v.linkInBio,
      rateFbBioBps: v.fbBio,
      rateManychatGrowthBps: v.growth,
      retainerCents: v.retainerCents,
      createdBy: actor.userId,
    };
    const [saved] = await tx
      .insert(commissionRules)
      .values(values)
      .onConflictDoUpdate({
        target: [
          commissionRules.brandId,
          commissionRules.campaignId,
          commissionRules.creatorId,
          commissionRules.effectiveFrom,
        ],
        set: {
          rateManychatBps: v.manychat,
          rateLinkInBioBps: v.linkInBio,
          rateFbBioBps: v.fbBio,
          rateManychatGrowthBps: v.growth,
          retainerCents: v.retainerCents,
          createdBy: actor.userId,
          createdAt: new Date(),
        },
      })
      .returning({ id: commissionRules.id });

    const later = await tx
      .select({ id: commissionRules.id, effectiveFrom: commissionRules.effectiveFrom })
      .from(commissionRules)
      .where(and(sameScope(v), gt(commissionRules.effectiveFrom, v.effectiveFrom)))
      .orderBy(asc(commissionRules.effectiveFrom));
    const replaced = later.filter((r) => r.effectiveFrom <= today);
    if (replaced.length)
      await tx.delete(commissionRules).where(
        inArray(
          commissionRules.id,
          replaced.map((r) => r.id),
        ),
      );
    const until = later.find((r) => r.effectiveFrom > today)?.effectiveFrom ?? null;

    const changes: { field: string; from: string; to: string }[] = [];
    const cmp = (field: string, a: number | undefined, b: number, fmt: (n: number) => string) => {
      if (a === undefined || a !== b) changes.push({ field, from: a === undefined ? 'Default' : fmt(a), to: fmt(b) });
    };
    cmp('ManyChat', before?.rateManychatBps, v.manychat, pct);
    cmp('Link-in-bio', before?.rateLinkInBioBps, v.linkInBio, pct);
    cmp('Facebook bio button', before?.rateFbBioBps, v.fbBio, pct);
    cmp('ManyChat growth', before?.rateManychatGrowthBps, v.growth, pct);
    if (v.target === 'creator') cmp('Monthly retainer', before?.retainerCents, v.retainerCents, usd);

    await audit(tx, actor, {
      action: 'commission_rule.save',
      entityType: 'commission_rule',
      entityId: saved.id,
      brandId: v.brandId,
      before: before
        ? {
            manychat: before.rateManychatBps,
            linkInBio: before.rateLinkInBioBps,
            fbBio: before.rateFbBioBps,
            growth: before.rateManychatGrowthBps,
            retainerCents: before.retainerCents,
          }
        : null,
      after: {
        subject,
        effectiveFrom: v.effectiveFrom,
        changes,
        ...(replaced.length ? { replacedFrom: replaced.map((r) => r.effectiveFrom) } : {}),
      },
    });
    await queueStatementRecompute({ brandId: v.brandId, from: v.effectiveFrom, tx, cause: 'rule' });
    return { subject, until };
  });
}
