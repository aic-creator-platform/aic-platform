/* AIC Creator Platform: telling people when a brand's Amazon data stops arriving. One alert per brand, per kind,
   per day: a Discord message ('sync-fail'), an email to the sync-alerts recipients (every admin while none are
   chosen), and a bell notification for every admin (and, when the brand must reconnect, for the brand's own team). Queued inside the caller's
   transaction, so an alert exists only if the failure it reports was recorded. */
import 'server-only';
import { and, eq, gte, isNull } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { brandMembers, notifications, users } from '@/db/schema';
import { hashToken } from '../crypto';
import { noticeEmail } from '../email';
import { env } from '../env';
import { notifyUser, queueDiscord, queueEmail } from '../notify';
import { getSetting } from '../settings';

export type AlertKind = 'sync-failed' | 'expired';

export interface AlertInput {
  brandId: string;
  brandName: string;
  kind: AlertKind;
  /** a safe, fixed message (AmazonError messages are) */
  message: string;
  lastGoodSyncAt: Date | null;
  now: Date;
}

async function notifyOnce(tx: Tx, userId: string, since: Date, note: { title: string; body: string; href: string }) {
  const [seen] = await tx
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.title, note.title),
        eq(notifications.href, note.href),
        gte(notifications.createdAt, since),
      ),
    )
    .limit(1);
  if (!seen) await notifyUser(tx, userId, note);
}

export async function alertAmazonProblem(tx: Tx, a: AlertInput): Promise<void> {
  const day = a.now.toISOString().slice(0, 10);
  const dayStart = new Date(day + 'T00:00:00Z');
  const base = env().APP_URL;
  const expired = a.kind === 'expired';
  const title = expired ? `Amazon Ads needs reconnecting: ${a.brandName}` : `Amazon sync failed: ${a.brandName}`;
  const lastGood = a.lastGoodSyncAt ? a.lastGoodSyncAt.toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'never';
  const lines = [a.message, 'Last good sync: ' + lastGood + '.'];
  const key = `amazon.alert:${a.kind}:${a.brandId}:${day}`;

  await queueDiscord(tx, { event: 'sync-fail', title, lines, url: base + '/admin/sync' }, key + ':discord');

  const admins = await tx
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(and(eq(users.role, 'admin'), isNull(users.deactivatedAt)));
  const alerts = await getSetting('sync-alerts');
  if (alerts.enabled) {
    // nobody chosen yet: the admins, so a failing sync never goes unnoticed
    for (const to of alerts.recipients.length ? alerts.recipients : admins.map((u) => u.email)) {
      const email = noticeEmail(to, title, lines, { label: 'Open sync monitoring', href: base + '/admin/sync' });
      // the dedupe key is stored in plain text, so it names the recipient by a short hash, never the address
      await queueEmail(tx, email, key + ':email:' + (await hashToken(to.toLowerCase())).slice(0, 16));
    }
  }

  const note = { title, body: a.message, href: '/admin/sync' };
  for (const u of admins) await notifyOnce(tx, u.id, dayStart, note);

  if (expired) {
    const team = await tx
      .select({ id: users.id })
      .from(brandMembers)
      .innerJoin(users, eq(users.id, brandMembers.userId))
      .where(and(eq(brandMembers.brandId, a.brandId), isNull(users.deactivatedAt)));
    const brandNote = {
      title: 'Reconnect Amazon Ads',
      body: 'Amazon stopped accepting AIC’s access. Connect Amazon Ads again so creator sales keep syncing.',
      href: '/brand/settings',
    };
    for (const u of team) await notifyOnce(tx, u.id, dayStart, brandNote);
  }
}
