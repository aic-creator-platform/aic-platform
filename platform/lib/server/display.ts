/* AIC Creator Platform: turning database values into the display strings the screens' tables show ("Dec 2",
   "3 days", "$1,284.50"). Server-side twins of lib/format, for the data functions that build TableData. */
import 'server-only';
import { MONTHS, moneyText } from '@/lib/format';
import type { PlacementKind } from '@/lib/types';

export const PLACEMENT_NAME: Record<PlacementKind, string> = {
  manychat: 'ManyChat',
  'link-in-bio': 'Link-in-bio',
  'facebook-bio-button': 'Facebook bio button',
  'manychat-growth': 'ManyChat growth',
};

const asDate = (d: Date | string) => (typeof d === 'string' ? new Date(d.length === 10 ? d + 'T00:00:00Z' : d) : d);

/** "Dec 2" (UTC calendar day) */
export function shortDate(d: Date | string): string {
  const x = asDate(d);
  return MONTHS[x.getUTCMonth()] + ' ' + x.getUTCDate();
}

/** "Dec 2, 2026" */
export function longDate(d: Date | string): string {
  const x = asDate(d);
  return shortDate(x) + ', ' + x.getUTCFullYear();
}

/** whole days between a moment and now: "Today", "1 day", "6 days" */
export function waited(since: Date, now = new Date()): string {
  const days = Math.floor((now.getTime() - since.getTime()) / 86_400_000);
  return days <= 0 ? 'Today' : days === 1 ? '1 day' : days + ' days';
}

/** "4 min ago", "2 hours ago", "Yesterday", "Nov 28" */
export function ago(d: Date | null | undefined, now = new Date()): string {
  if (!d) return 'Never';
  const mins = Math.floor((now.getTime() - d.getTime()) / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return mins + ' min ago';
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : hours + ' hours ago';
  if (hours < 48) return 'Yesterday';
  return shortDate(d);
}

/** cents as "$1,284.50" */
export const cents = (c: number) => moneyText(c / 100);

export const placementNames = (ps: PlacementKind[]) => ps.map((p) => PLACEMENT_NAME[p]).join(', ');

/** Licensed stock product photos (docs/image-sources.md), for a campaign whose own product photo isn't uploaded yet,
    so no product slot is ever empty. The same campaign always gets the same photo. */
/** a campaign's product photo: its own (a file under /images, or an https image link pasted when editing the
    campaign), or '' when it has none (screens then show a plain product tile, never a stock photo) */
export function productPhoto(key: string | null | undefined, _campaignId?: string): string {
  return key ?? '';
}
