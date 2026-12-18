/* AIC Creator Platform: the placements, their names and the icon each one wears (a-iconTile).
   A creator chooses ManyChat, link-in-bio and the Facebook bio button; choosing ManyChat also brings the ManyChat
   growth link (for ManyChat growth tools), which has its own Amazon tag and its own commission rate. */
import type { ChosenPlacement, Placement, PlacementKind } from '@/lib/types';

/** every placement, in the order screens list them */
export const PLACEMENT_ORDER: PlacementKind[] = ['manychat', 'manychat-growth', 'link-in-bio', 'facebook-bio-button'];
/** the placements a creator chooses */
export const CHOSEN_PLACEMENTS = [
  'manychat',
  'link-in-bio',
  'facebook-bio-button',
] as const satisfies readonly ChosenPlacement[];

/** the links a creator gets for the placements they chose (ManyChat brings the growth link) */
export function linkPlacements(chosen: readonly PlacementKind[]): PlacementKind[] {
  const set = new Set<PlacementKind>(chosen);
  if (set.has('manychat')) set.add('manychat-growth');
  return PLACEMENT_ORDER.filter((p) => set.has(p));
}

/** the highest commission rate a placement may have, in percent (the database allows up to 15000 bps) */
export const MAX_RATE_PCT = 150;

export const PLACEMENT_ICON: Record<PlacementKind, string> = {
  manychat: 'i-chat',
  'link-in-bio': 'i-bio',
  'facebook-bio-button': 'i-tap',
  'manychat-growth': 'i-chart',
};
export const PLACEMENT_NAME: Record<PlacementKind, Placement['name']> = {
  manychat: 'ManyChat',
  'link-in-bio': 'Link-in-bio',
  'facebook-bio-button': 'Facebook bio button',
  'manychat-growth': 'ManyChat growth',
};
