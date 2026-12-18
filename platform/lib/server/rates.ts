/* AIC Creator Platform: the commission rates a screen shows, in percent, as of today in the money timezone. They come
   from the same rule book the statements are priced with (lib/server/money/rules.ts), so the page and the money
   agree:
   - campaignRates(): a campaign's headline before any creator's own terms: the campaign's rule, its own rates, the
     brand's default rule, the platform's rule, else 0%.
   - creatorCampaignRates(): what one creator earns on one campaign today, every level included (their terms for
     the campaign, their rule for the brand, then the headline).
   - creatorCampaignTerms(): the same with their monthly retainer. Every page that shows an invite reads this. */
import 'server-only';
import { eq } from 'drizzle-orm';
import { campaigns } from '@/db/schema';
import type { PlacementKind } from '@/lib/types';
import { db } from './db';
import { getMoneySettings } from './money/config';
import { todayIn } from './money/dates';
import { loadRuleBook, NO_RATES, type Rates as Bps, type RuleBook } from './money/rules';
import { isUuid } from './money/sqlx';

export type Rates = Record<PlacementKind, number>;

/** basis points as percent for showing (1250 -> 12.5) */
const asPct = (r: Readonly<Bps>): Rates => ({
  manychat: r.manychat / 100,
  'link-in-bio': r['link-in-bio'] / 100,
  'facebook-bio-button': r['facebook-bio-button'] / 100,
  'manychat-growth': r['manychat-growth'] / 100,
});

async function bookFor(campaignId: string): Promise<{ book: RuleBook; brandId: string; today: string } | null> {
  if (!isUuid(campaignId)) return null; // ids come from the database, lower-case
  const [c] = await db()
    .select({ brandId: campaigns.brandId })
    .from(campaigns)
    .where(eq(campaigns.id, campaignId))
    .limit(1);
  if (!c) return null;
  const { timezone } = await getMoneySettings();
  const today = todayIn(timezone);
  return { book: await loadRuleBook(db(), { through: today, brandIds: [c.brandId] }), brandId: c.brandId, today };
}

/** percent per placement for a campaign, as of today (0 for a campaign that doesn't exist) */
export async function campaignRates(campaignId: string): Promise<Rates> {
  const b = await bookFor(campaignId);
  if (!b) return asPct(NO_RATES);
  return asPct(b.book.campaignRatesFor({ brandId: b.brandId, campaignId, day: b.today }).rates);
}

/** percent per placement one creator earns on a campaign today, their own terms included */
export async function creatorCampaignRates(creatorId: string, campaignId: string): Promise<Rates> {
  const b = await bookFor(campaignId);
  if (!b || !isUuid(creatorId)) return asPct(NO_RATES);
  return asPct(b.book.ratesFor({ creatorId, brandId: b.brandId, campaignId, day: b.today }).rates);
}

/** what one creator is offered (or earns) on one campaign today: percent per placement, and the retainer in dollars */
export async function creatorCampaignTerms(
  creatorId: string,
  campaignId: string,
): Promise<{ rates: Rates; retainer: number }> {
  const b = await bookFor(campaignId);
  if (!b || !isUuid(creatorId)) return { rates: asPct(NO_RATES), retainer: 0 };
  return {
    rates: asPct(b.book.ratesFor({ creatorId, brandId: b.brandId, campaignId, day: b.today }).rates),
    retainer:
      b.book.retainerFor({ creatorId, brandId: b.brandId, firstDay: b.today, activeCampaignIds: [campaignId] }).cents /
      100,
  };
}
