/* AIC Creator Platform: turning an invite into an account. The invite's email is the account's email (whatever the
   form says), the invite is spent in the same transaction that creates the account, and the person is signed in
   straight after, so the next onboarding steps run on their own session. */
import 'server-only';
import { and, eq, isNull } from 'drizzle-orm';
import { headers } from 'next/headers';
import type { Tx } from '@/db/client';
import { accounts, brandMembers, brands, campaignCreators, campaigns, creators, users } from '@/db/schema';
import { freeCreatorSlug } from './applications';
import { audit } from './audit';
import { closedCampaign } from './campaign-invites';
import { emitEvent } from './webhooks';
import { getAuth, hashPassword } from './auth';
import { db } from './db';
import { env } from './env';
import { findInvite, spendInvite, type Invite } from './invites';
import { queueDiscord } from './notify';
import { ActionError } from './viewer';

export const EXPIRED = 'This link has expired or was already used. Ask the AIC team for a new one.';
const HAS_ACCOUNT = 'You already have an account with this email. Sign in instead.';

async function newUser(
  tx: Tx,
  v: { name: string; email: string; role: 'admin' | 'brand' | 'creator'; passwordHash: string },
) {
  const existing = await tx.select({ id: users.id }).from(users).where(eq(users.email, v.email)).limit(1);
  if (existing.length) throw new ActionError(HAS_ACCOUNT, 'conflict');
  const [u] = await tx
    .insert(users)
    .values({ name: v.name, email: v.email, role: v.role, emailVerified: true })
    .returning({ id: users.id });
  await tx
    .insert(accounts)
    .values({ userId: u.id, accountId: u.id, providerId: 'credential', password: v.passwordHash });
  return u.id;
}

async function signInAfter(email: string, password: string) {
  await getAuth().api.signInEmail({ body: { email, password, rememberMe: true }, headers: await headers() });
}

/** an open invite of the right kind, or the expired-link error */
export async function openInvite(token: string, kind: Invite['kind']): Promise<Invite> {
  const inv = await findInvite(token, kind);
  if (!inv) throw new ActionError(EXPIRED, 'not-found');
  return inv;
}

/* ---- creators ---- */

/** the campaign an invite brings the creator into: their enrolment becomes active */
async function joinCampaign(tx: Tx, campaignId: string, creatorId: string, slug: string) {
  const [row] = await tx
    .select({ status: campaignCreators.status })
    .from(campaignCreators)
    .where(and(eq(campaignCreators.campaignId, campaignId), eq(campaignCreators.creatorId, creatorId)))
    .limit(1);
  if (row) {
    await tx
      .update(campaignCreators)
      .set({ status: 'active', joinedAt: new Date() })
      .where(and(eq(campaignCreators.campaignId, campaignId), eq(campaignCreators.creatorId, creatorId)));
  } else {
    await tx
      .insert(campaignCreators)
      .values({ campaignId, creatorId, status: 'active', aaAdgroupId: slug.slice(0, 60), joinedAt: new Date() });
  }
}

export async function createCreatorFromInvite(token: string, name: string, password: string): Promise<void> {
  const inv = await openInvite(token, 'creator');
  const passwordHash = await hashPassword(password);
  await db().transaction(async (tx) => {
    if (!(await spendInvite(tx, inv.id))) throw new ActionError(EXPIRED, 'conflict');
    const userId = await newUser(tx, { name, email: inv.email, role: 'creator', passwordHash });
    let creator =
      (inv.creatorId && (await tx.select().from(creators).where(eq(creators.id, inv.creatorId)).limit(1))[0]) ||
      (await tx.select().from(creators).where(eq(creators.email, inv.email)).limit(1))[0];
    if (creator) {
      if (creator.userId) throw new ActionError(HAS_ACCOUNT, 'conflict');
      [creator] = await tx
        .update(creators)
        .set({ userId, name, status: 'active', updatedAt: new Date() })
        .where(and(eq(creators.id, creator.id), isNull(creators.userId)))
        .returning();
    } else {
      [creator] = await tx
        .insert(creators)
        .values({ userId, slug: await freeCreatorSlug(tx, name), name, email: inv.email, status: 'active' })
        .returning();
    }
    let campaignName: string | null = null;
    if (inv.campaignId) {
      const [c] = await tx
        .select({
          name: campaigns.name,
          brand: brands.name,
          status: campaigns.status,
          endsOn: campaigns.endsOn,
          brandArchivedAt: brands.archivedAt,
        })
        .from(campaigns)
        .innerJoin(brands, eq(brands.id, campaigns.brandId))
        .where(eq(campaigns.id, inv.campaignId))
        .limit(1);
      // a campaign that closed while the invite waited: they still get their account, just not the campaign
      if (c && !closedCampaign(c)) {
        await joinCampaign(tx, inv.campaignId, creator.id, creator.slug);
        campaignName = c.name + ' for ' + c.brand;
      }
    }
    await audit(
      tx,
      { userId, role: 'creator' },
      {
        action: 'creator.onboard.account',
        entityType: 'creator',
        entityId: creator.id,
        after: { inviteId: inv.id, campaignId: inv.campaignId },
      },
    );
    await emitEvent(tx, 'creator.activated', { creatorId: creator.id, slug: creator.slug, name: creator.name });
    await queueDiscord(tx, {
      event: 'step',
      title: 'Onboarding: account created',
      lines: [`**${name}** created their account` + (campaignName ? `, joining ${campaignName}.` : '.')],
      url: env().APP_URL + '/admin/creators/' + creator.slug,
    });
  });
  await signInAfter(inv.email, password);
}

/* ---- brand users ---- */

export async function createBrandUserFromInvite(token: string, name: string, password: string): Promise<void> {
  const inv = await openInvite(token, 'brand-user');
  if (!inv.brandId) throw new ActionError(EXPIRED, 'not-found');
  const passwordHash = await hashPassword(password);
  await db().transaction(async (tx) => {
    if (!(await spendInvite(tx, inv.id))) throw new ActionError(EXPIRED, 'conflict');
    const userId = await newUser(tx, { name, email: inv.email, role: 'brand', passwordHash });
    const members = await tx
      .select({ userId: brandMembers.userId })
      .from(brandMembers)
      .where(eq(brandMembers.brandId, inv.brandId!));
    await tx.insert(brandMembers).values({ brandId: inv.brandId!, userId, role: members.length ? 'member' : 'owner' });
    await audit(
      tx,
      { userId, role: 'brand' },
      {
        action: 'brand_user.onboard.account',
        entityType: 'user',
        entityId: userId,
        brandId: inv.brandId,
        after: { inviteId: inv.id },
      },
    );
  });
  await signInAfter(inv.email, password);
}

/* ---- admins: the invite lands on Set a password ---- */

export async function createAdminFromInvite(token: string, password: string): Promise<void> {
  const inv = await openInvite(token, 'admin');
  const passwordHash = await hashPassword(password);
  await db().transaction(async (tx) => {
    if (!(await spendInvite(tx, inv.id))) throw new ActionError(EXPIRED, 'conflict');
    const userId = await newUser(tx, {
      name: inv.name ?? inv.email.split('@')[0],
      email: inv.email,
      role: 'admin',
      passwordHash,
    });
    await audit(
      tx,
      { userId, role: 'admin' },
      { action: 'admin.onboard.account', entityType: 'user', entityId: userId, after: { inviteId: inv.id } },
    );
  });
}
