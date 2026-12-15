'use server';
/* AIC Creator Platform: Instagram and Facebook, from the creator's side. Connecting is a browser navigation to
   /api/meta/connect (consent happens on Meta's own page); disconnecting is this action. The work is in
   lib/server/meta. */
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { creators } from '@/db/schema';
import { runAction, uuid, type Answer } from '@/lib/server/action';
import { audit } from '@/lib/server/audit';
import { db } from '@/lib/server/db';
import { noticeEmail } from '@/lib/server/email';
import { env } from '@/lib/server/env';
import { limit } from '@/lib/server/limits';
import { disconnect } from '@/lib/server/meta/connect';
import { queueEmail } from '@/lib/server/notify';
import type { Fields } from './types';
import { ActionError, clientIp, requireActor } from '@/lib/server/viewer';
import { ROUTES } from '@/lib/routes';

/** Disconnect an Instagram or Facebook login: AIC stops reading its accounts; past figures stay. */
export async function disconnectMetaLogin(f: Fields): Promise<Answer> {
  return runAction('disconnectMetaLogin', z.object({ id: uuid }), f, async (input) => {
    const v = await requireActor('creator');
    await disconnect(v, input.id, { ip: await clientIp() });
  });
}

/** Admins: email a creator whose Instagram or Facebook connection expired, asking them to reconnect (one reminder
    per creator per day). */
export async function sendReconnectReminder(f: Fields): Promise<Answer> {
  return runAction('sendReconnectReminder', z.object({ creator_id: uuid }), f, async (input) => {
    const v = await requireActor('admin');
    const [c] = await db()
      .select({ id: creators.id, name: creators.name, email: creators.email })
      .from(creators)
      .where(eq(creators.id, input.creator_id))
      .limit(1);
    if (!c) throw new ActionError('That creator no longer exists.', 'not-found');
    try {
      await limit('reconnect-reminder:' + c.id, 1, 24 * 60 * 60);
    } catch (err) {
      if (err instanceof ActionError && err.code === 'rate-limited')
        throw new ActionError('A reminder already went to this creator today.', 'rate-limited');
      throw err;
    }
    const first = c.name.trim().split(/\s+/)[0] || 'there';
    await db().transaction(async (tx) => {
      await queueEmail(
        tx,
        noticeEmail(
          c.email,
          'Reconnect your Instagram or Facebook on AIC',
          [
            `Hi ${first}, your Instagram or Facebook connection on AIC has expired, so your followers and post figures have stopped updating.`,
            'Reconnecting takes under a minute: sign in on Facebook or Instagram itself. AIC never sees your password.',
          ],
          { label: 'Reconnect now', href: env().APP_URL + ROUTES.creatorAccounts },
        ),
      );
      await audit(
        tx,
        v,
        { action: 'creator.reconnect_reminder', entityType: 'creator', entityId: c.id },
        await clientIp(),
      );
    });
  });
}
