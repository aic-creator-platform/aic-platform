/* AIC Creator Platform: the admin settings that aren't tied to a brand: white-label, Discord, the subscription hook
   and sync alerts. Admin-only, each save audited. Secrets (the Discord webhook URL) are stored encrypted and only
   ever shown masked. An outbound URL an admin types (the subscription endpoint) must be https on a public host. */
import 'server-only';
import { audit } from './audit';
import { db } from './db';
import { deliverDiscord } from './discord';
import { discordWebhookUrl, getSetting, getSettingSecret, saveSetting, type SettingValue } from './settings';
import { ActionError, type Viewer } from './viewer';
import { isNull } from 'drizzle-orm';
import { brands } from '@/db/schema';

export async function saveWhiteLabel(actor: Viewer, v: SettingValue<'white-label'>): Promise<void> {
  const before = await getSetting('white-label');
  await db().transaction(async (tx) => {
    await saveSetting(tx, 'white-label', v, { userId: actor.userId });
    await audit(tx, actor, {
      action: 'settings.white_label',
      entityType: 'setting',
      entityId: 'white-label',
      before,
      after: v,
    });
  });
}

/** `webhook`: a new URL to save, '' to remove it, undefined to keep the saved one */
export async function saveDiscord(
  actor: Viewer,
  v: { webhook?: string; onApplication: boolean; onStep: boolean; onSyncFail?: boolean },
): Promise<void> {
  if (v.webhook) {
    const ok = discordWebhookUrl.safeParse(v.webhook);
    if (!ok.success) throw new ActionError(ok.error.issues[0].message);
  }
  const before = await getSetting('discord');
  const value = { onApplication: v.onApplication, onStep: v.onStep, onSyncFail: v.onSyncFail ?? before.onSyncFail };
  await db().transaction(async (tx) => {
    await saveSetting(tx, 'discord', value, {
      userId: actor.userId,
      ...(v.webhook === undefined ? {} : { secret: v.webhook || null }),
    });
    await audit(tx, actor, {
      action: 'settings.discord',
      entityType: 'setting',
      entityId: 'discord',
      before,
      after: { ...value, webhook: v.webhook === undefined ? 'unchanged' : v.webhook ? 'replaced' : 'removed' },
    });
  });
}

/** sends straight away (not queued), so the admin learns at once whether the URL works */
export async function testDiscord(): Promise<void> {
  if (!(await getSettingSecret('discord'))) throw new ActionError('Save a webhook URL first.');
  try {
    await deliverDiscord(
      { event: 'application', title: 'Test message from AIC', lines: ['Discord notifications are set up.'] },
      { force: true },
    );
  } catch {
    throw new ActionError('Discord didn’t accept the message. Check the webhook URL and try again.');
  }
}

/** an https URL on a public host: no IP literals, no localhost or internal names (the server will call it) */
export function publicHttpsUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new ActionError('Enter a full URL, starting with https://');
  }
  if (u.protocol !== 'https:') throw new ActionError('The endpoint must use https.');
  if (u.username || u.password) throw new ActionError('Leave the user name and password out of the URL.');
  const host = u.hostname.toLowerCase();
  if (
    /^\[?[0-9a-f:.]+\]?$/.test(host) ||
    !host.includes('.') ||
    /(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/.test(host)
  )
    throw new ActionError('Use the endpoint’s public domain name.');
  if (u.port && u.port !== '443') throw new ActionError('Use the standard https port.');
  return u.toString();
}

export async function saveSubscriptionEndpoint(actor: Viewer, url: string): Promise<void> {
  const endpointUrl = url.trim() ? publicHttpsUrl(url) : '';
  const before = await getSetting('subscriptions');
  await db().transaction(async (tx) => {
    await saveSetting(tx, 'subscriptions', { endpointUrl }, { userId: actor.userId });
    await audit(tx, actor, {
      action: 'settings.subscriptions',
      entityType: 'setting',
      entityId: 'subscriptions',
      before,
      after: { endpointUrl },
    });
  });
}

export async function saveSyncAlerts(actor: Viewer, recipients: string[], enabled = true): Promise<void> {
  const before = await getSetting('sync-alerts');
  const value = { enabled, recipients: [...new Set(recipients)] };
  await db().transaction(async (tx) => {
    await saveSetting(tx, 'sync-alerts', value, { userId: actor.userId });
    await audit(tx, actor, {
      action: 'settings.sync_alerts',
      entityType: 'setting',
      entityId: 'sync-alerts',
      before,
      after: value,
    });
  });
}

/** The money rules: which sales commission is paid on (the linked product, or every product of the brand: the
    "total" with brand halo), how many days after a month is final its statements lock, and the timezone days are
    counted in. Saving works out every live brand's open statements again (locked and paid ones never change). */
export async function saveMoneySettings(actor: Viewer, v: SettingValue<'money'>): Promise<void> {
  if (actor.role !== 'admin') throw new ActionError('Only the AIC team can change the money settings.', 'forbidden');
  const before = await getSetting('money');
  const { queueStatementRecompute } = await import('./money/jobs');
  await db().transaction(async (tx) => {
    await saveSetting(tx, 'money', v, { userId: actor.userId });
    await audit(tx, actor, {
      action: 'setting.update',
      entityType: 'platform_setting',
      entityId: 'money',
      before,
      after: v,
    });
    if (before.base === v.base && before.timezone === v.timezone && before.lockAfterDays === v.lockAfterDays) return;
    const live = await tx.select({ id: brands.id }).from(brands).where(isNull(brands.archivedAt));
    const from = new Date(Date.now() - 62 * 86_400_000).toISOString().slice(0, 10);
    for (const b of live) await queueStatementRecompute({ brandId: b.id, from, tx, cause: 'settings' });
  });
}
