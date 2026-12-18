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

/** What Amazon reports for a creator or campaign but not for one link: it hides a link's own figures until the link
    has 10 clicks. Every list split by placement ends with this row when there is any, so it adds up to its total. */
export const HIDDEN_LINKS_NAME = 'Links under 10 clicks';
/** the same, for the lists a brand or admin reads */
export const HIDDEN_LINKS_WHY =
  'Amazon shows a link’s own figures once it has 10 clicks; until then they are on the last row.';
export const placementName = (p: PlacementKind | null): string => (p ? PLACEMENT_NAME[p] : HIDDEN_LINKS_NAME);
/** how a statement explains that line */
export const HIDDEN_LINKS_NOTE =
  'Amazon shows a link’s own figures once it has 10 clicks. Until then its sales are on the “' +
  HIDDEN_LINKS_NAME +
  '” line, at the lowest rate of the links they could have come from.';
