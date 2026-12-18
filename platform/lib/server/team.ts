/* AIC Creator Platform: inviting people. An admin can invite an admin, a brand user (to one brand) or a creator;
   the invite email links to the right first step (lib/server/invites.ts). An email that already has a brand account
   is added to the brand; any other email with an account is refused (the admin is told). */
import 'server-only';
import { and, eq, isNull, or } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { brandMembers, brands, campaignCreators, creators, invites, users } from '@/db/schema';
import { freeCreatorSlug } from './applications';
import { audit } from './audit';
import { db } from './db';
import { inviteEmail, noticeEmail } from './email';
import { env } from './env';
import { createInvite, INVITE_DAYS } from './invites';
import { queueEmail } from './notify';
import { ActionError, assertBrand, type Viewer } from './viewer';

export type InviteRole = 'admin' | 'brand' | 'creator';

/** A brand by its id or URL slug (what the screens send), or by its exact name while one open brand has it. Two
    brands can share a name (one may be archived), so a name that could mean either finds nothing. */
export async function findBrand(ref: string) {
  const isUuid = /^[0-9a-f-]{36}$/i.test(ref);
  const rows = await db()
    .select({ id: brands.id, name: brands.name, slug: brands.slug, archivedAt: brands.archivedAt })
    .from(brands)
    .where(isUuid ? eq(brands.id, ref) : or(eq(brands.slug, ref), eq(brands.name, ref)));
  const named = rows.filter((r) => r.name === ref && !r.archivedAt);
  const b = isUuid ? rows[0] : (rows.find((r) => r.slug === ref) ?? (named.length === 1 ? named[0] : undefined));
  return b ? { id: b.id, name: b.name, slug: b.slug } : null;
}

/** Puts someone who already has a brand account on a brand's team: a teammate taken off it who is coming back, or
    someone who works on a second brand. Their account works again if it had been switched off, and they get an email
    saying so. False when the email has no brand account (they need an invite, or it is a creator's or an admin's). */
export async function addExistingMember(
  tx: Tx,
  actor: Viewer,
  brand: { id: string; name: string },
  emailAddress: string,
): Promise<{ name: string } | null> {
  const [u] = await tx.select().from(users).where(eq(users.email, emailAddress)).limit(1).for('update');
  if (!u || u.role !== 'brand') return null;
  const members = await tx
    .select({ userId: brandMembers.userId })
    .from(brandMembers)
    .where(eq(brandMembers.brandId, brand.id));
  if (members.some((m) => m.userId === u.id) && !u.deactivatedAt)
    throw new ActionError('They’re already on this brand’s team.', 'conflict');
  await tx
    .insert(brandMembers)
    .values({ brandId: brand.id, userId: u.id, role: members.length ? 'member' : 'owner' })
    .onConflictDoNothing();
  if (u.deactivatedAt)
    await tx.update(users).set({ deactivatedAt: null, updatedAt: new Date() }).where(eq(users.id, u.id));
  await audit(tx, actor, {
    action: 'brand_member.add',
    entityType: 'user',
    entityId: u.id,
    brandId: brand.id,
    after: { name: u.name },
  });
  await queueEmail(
    tx,
    noticeEmail(
      u.email,
      'You’re on ' + brand.name + ' in AIC',
      [actor.name + ' added you to ' + brand.name + '. Sign in with this email and your password to see it.'],
      { label: 'Sign in', href: env().APP_URL + '/sign-in' },
    ),
  );
  return { name: u.name };
}

export async function inviteUser(
  actor: Viewer,
  v: { name: string | undefined; email: string; role: InviteRole; brand?: string },
): Promise<{ url?: string; name: string }> {
  const brand = v.role === 'brand' ? await findBrand(v.brand ?? '') : null;
  if (v.role === 'brand' && !brand) throw new ActionError('Choose the brand they work for.');
  return db().transaction(async (tx) => {
    const taken = await tx
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(eq(users.email, v.email))
      .limit(1);
    if (taken.length && brand) {
      const added = await addExistingMember(tx, actor, brand, v.email);
      if (added) return added;
    }
    if (taken.length)
      throw new ActionError(
        'That email already has ' +
          (taken[0].role === 'admin' ? 'an AIC admin' : taken[0].role === 'brand' ? 'a brand' : 'a creator') +
          ' account.',
        'conflict',
      );
    let creatorId: string | null = null;
    if (v.role === 'creator') {
      const [existing] = await tx
        .select({ id: creators.id })
        .from(creators)
        .where(eq(creators.email, v.email))
        .limit(1);
      creatorId =
        existing?.id ??
        (
          await tx
            .insert(creators)
            .values({
              slug: await freeCreatorSlug(tx, v.name || v.email.split('@')[0]),
              name: v.name || v.email.split('@')[0],
              email: v.email,
              status: 'invited',
            })
            .returning({ id: creators.id })
        )[0].id;
    }
    const inv = await createInvite(tx, {
      kind: v.role === 'admin' ? 'admin' : v.role === 'brand' ? 'brand-user' : 'creator',
      email: v.email,
      name: v.name ?? null,
      brandId: brand?.id ?? null,
      creatorId,
      createdBy: actor.userId,
    });
    await audit(tx, actor, {
      action: 'user.invite',
      entityType: 'invite',
      entityId: inv.id,
      brandId: brand?.id ?? null,
      after: { email: v.email, role: v.role, brand: brand?.name ?? null },
    });
    const what =
      v.role === 'admin' ? 'the AIC team' : v.role === 'brand' ? brand!.name + ' on AIC' : 'AIC as a creator';
    await queueEmail(
      tx,
      inviteEmail(v.email, { who: actor.name, what, url: inv.url, days: INVITE_DAYS }),
      undefined,
      true,
    );
    return { url: inv.url, name: v.name || v.email };
  });
}

/** Takes back an invite that hasn't been used: its link stops working at once. Admins withdraw any; a brand's team
    their own brand's. A campaign invite also takes the creator off the campaign's waiting list. */
export async function withdrawInvite(actor: Viewer, inviteId: string): Promise<void> {
  await db().transaction(async (tx) => {
    const [inv] = await tx.select().from(invites).where(eq(invites.id, inviteId)).limit(1).for('update');
    if (!inv || (actor.role !== 'admin' && (inv.kind !== 'brand-user' || !inv.brandId)))
      throw new ActionError('That invite no longer exists.', 'not-found');
    if (actor.role !== 'admin') assertBrand(actor, inv.brandId!);
    if (inv.acceptedAt) throw new ActionError('They’ve already used this invite.', 'conflict');
    if (inv.revokedAt) return;
    await tx.update(invites).set({ revokedAt: new Date() }).where(eq(invites.id, inv.id));
    if (inv.campaignId && inv.creatorId) {
      // someone who never joined leaves no trace on the campaign; someone who had is back to "removed"
      const mine = and(
        eq(campaignCreators.campaignId, inv.campaignId),
        eq(campaignCreators.creatorId, inv.creatorId),
        eq(campaignCreators.status, 'invited'),
      );
      await tx.delete(campaignCreators).where(and(mine, isNull(campaignCreators.joinedAt)));
      await tx.update(campaignCreators).set({ status: 'removed' }).where(mine);
    }
    await audit(tx, actor, {
      action: 'invite.withdraw',
      entityType: 'invite',
      entityId: inv.id,
      brandId: inv.brandId,
      after: { email: inv.email },
    });
  });
}

/** A fresh link for someone invited who hasn't set up their account (Users and roles, "Copy invite link"): the
    same person, role and brand. The link sent before stops working. Admins only (the action checks). */
export async function reissueInvite(actor: Viewer, inviteId: string): Promise<{ url: string; name: string }> {
  return db().transaction(async (tx) => {
    const [old] = await tx.select().from(invites).where(eq(invites.id, inviteId)).limit(1);
    if (!old || old.acceptedAt || old.revokedAt)
      throw new ActionError('That invite was used or withdrawn.', 'not-found');
    const taken = await tx.select({ id: users.id }).from(users).where(eq(users.email, old.email)).limit(1);
    if (taken.length) throw new ActionError('They already have an account. They can sign in.', 'conflict');
    const inv = await createInvite(tx, {
      kind: old.kind,
      email: old.email,
      name: old.name,
      brandId: old.brandId,
      creatorId: old.creatorId,
      campaignId: old.campaignId,
      createdBy: actor.userId,
    });
    // a new link replaces the old one, whatever createInvite's own rules
    await tx.update(invites).set({ revokedAt: new Date() }).where(eq(invites.id, old.id));
    await audit(tx, actor, { action: 'invite.link', entityType: 'invite', entityId: inv.id, brandId: old.brandId });
    return { url: inv.url, name: old.name || old.email };
  });
}
