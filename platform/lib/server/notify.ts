/* AIC Creator Platform: queueing email and Discord messages from inside a change's transaction. The payloads are
   sealed (they hold addresses and links), and kick() runs them as soon as the response is sent. */
import 'server-only';
import type { Tx } from '@/db/client';
import { notifications } from '@/db/schema';
import type { DiscordMessage } from './discord';
import type { Email } from './email';
import { enqueue, kick } from './jobs';
import { sealPayload } from './payload';

/** `urgent`: someone is waiting for it (an invite), so it goes before any bulk send (runDueJobs) */
export async function queueEmail(tx: Tx, email: Email, dedupeKey?: string, urgent = false) {
  await enqueue(
    'email.send',
    { ...(await sealPayload(email)), ...(urgent ? { urgent: true } : {}) },
    { tx, dedupeKey },
  );
  kick();
}

export async function queueDiscord(tx: Tx, msg: DiscordMessage, dedupeKey?: string) {
  await enqueue('discord.send', await sealPayload(msg), { tx, dedupeKey });
  kick();
}

/** an in-app notification (the bell) for one user */
export async function notifyUser(tx: Tx, userId: string, note: { title: string; body: string; href: string }) {
  await tx.insert(notifications).values({ userId, ...note });
}
