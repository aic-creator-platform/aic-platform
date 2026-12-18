'use server';
/* AIC Creator Platform: the admin and brand settings forms: brands, campaigns, invites, commission rules, settings, API keys, report recipients.

   Each checks its fields and hands over to lib/server through runAction. */
import { z } from 'zod';
import { checkbox, dollarsCents, email, isoDate, list, percentBps, runAction, text, uuid } from '@/lib/server/action';
import { inviteCreatorsToCampaign } from '@/lib/server/campaign-invites';
import { saveRule } from '@/lib/server/commissions';
import { limit } from '@/lib/server/limits';
import * as platform from '@/lib/server/platform';
import * as keys from '@/lib/server/api-keys';
import * as links from '@/lib/server/invite-links';
import * as records from '@/lib/server/records';
import * as team from '@/lib/server/team';
import * as apps from '@/lib/server/applications';
import * as access from '@/lib/server/access';
import { ActionError, requireActor } from '@/lib/server/viewer';
import type { InviteLink } from '@/lib/types';
import type { Answer, Fields } from './types';

/** Brand API keys are shown once, when they're created: a saved key can't be revealed again. */
export async function revealApiKey(_f: Fields): Promise<{ ok: true; key: string } | { ok: false; error: string }> {
  return { ok: false, error: 'A saved key can’t be shown again. Create a new key, and revoke this one if it’s lost.' };
}

/* ---- applications ---- */
const byId = z.object({ id: uuid });

export async function approveApplication(
  f: Fields,
): Promise<{ ok: true; url?: string } | { ok: false; error: string }> {
  return runAction('approveApplication', byId, f, async ({ id }) => {
    const { url } = await apps.approveApplication(await requireActor('admin'), id);
    return { url };
  });
}

/** "Copy invite link" on an approved application: a fresh setup link for the admin to send */
export async function applicationLink(f: Fields): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  return runAction('applicationLink', byId, f, async ({ id }) => {
    const actor = await requireActor('admin');
    await limit('application-link:' + actor.userId, 30, 3600);
    const { url } = await apps.applicationSetupLink(actor, id);
    return { url };
  });
}

export async function declineApplication(f: Fields): Promise<Answer> {
  return runAction('declineApplication', byId, f, async ({ id }) => {
    await apps.declineApplication(await requireActor('admin'), id);
  });
}

/** opening Review marks a new application as under review */
export async function reviewApplication(f: Fields): Promise<Answer> {
  return runAction('reviewApplication', byId, f, async ({ id }) => {
    await apps.startReview(await requireActor('admin'), id);
  });
}

/* ---- people ---- */
export async function inviteUser(
  f: Fields,
): Promise<{ ok: true; url?: string; name: string } | { ok: false; error: string }> {
  const schema = z.object({
    name: z.string().trim().max(120, 'That’s too long.').optional(),
    email: email('Enter an email we can reply to.'),
    role: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.enum(['admin', 'brand', 'creator'], { error: 'Choose a role.' })),
    brand: z.string().trim().max(200).optional(),
  });
  return runAction('inviteUser', schema, f, async (v) => {
    return team.inviteUser(await requireActor('admin'), { ...v, name: v.name || undefined });
  });
}

/** Take back an invite that hasn't been used (Users, a brand's team, a campaign's waiting list). */
export async function withdrawInvite(f: Fields): Promise<Answer> {
  return runAction('withdrawInvite', byId, f, async ({ id }) => {
    await team.withdrawInvite(await requireActor('admin', 'brand'), id);
  });
}

/** "Copy invite link" for someone invited who hasn't set up their account: a fresh link for the admin to send */
export async function userInviteLink(
  f: Fields,
): Promise<{ ok: true; url: string; name: string } | { ok: false; error: string }> {
  return runAction('userInviteLink', byId, f, async ({ id }) => {
    const actor = await requireActor('admin');
    await limit('invite-link:' + actor.userId, 30, 3600);
    return team.reissueInvite(actor, id);
  });
}

/** Decline (or mark contacted) a brand's access request */
export async function setAccessRequest(f: Fields): Promise<Answer> {
  const schema = z.object({ id: uuid, status: z.enum(['contacted', 'declined'], { error: 'Choose what to do.' }) });
  return runAction('setAccessRequest', schema, f, async (v) => {
    await records.setAccessRequest(await requireActor('admin'), v.id, v.status);
  });
}

/* ---- brands and campaigns ---- */
export async function addBrand(
  f: Fields,
): Promise<{ ok: true; url: string; name: string } | { ok: false; error: string }> {
  const schema = z.object({
    brand_name: text(120, 'Enter the brand’s name.'),
    marketplace: text(40, 'Choose a marketplace.'),
    brand_user_name: z.string().trim().max(120, 'That’s too long.').optional(),
    brand_user_email: email('Enter the brand user’s email.'),
    request_id: z.union([z.literal(''), uuid]).optional(),
  });
  return runAction('addBrand', schema, f, async (v) =>
    records.addBrand(await requireActor('admin'), {
      name: v.brand_name,
      marketplace: v.marketplace,
      userName: v.brand_user_name || undefined,
      userEmail: v.brand_user_email,
      requestId: v.request_id || undefined,
    }),
  );
}

export async function createCampaign(f: Fields): Promise<Answer> {
  const schema = z.object({
    brand: text(200, 'Choose the brand this campaign is for.'),
    campaign_name: text(120, 'Name the campaign.'),
    amazon_product: text(500, 'Paste the product page link or its ASIN.'),
    starts: isoDate,
    ends: z.union([isoDate, z.literal('')]).optional(),
  });
  return runAction('createCampaign', schema, f, async (v) => {
    await records.createCampaign(await requireActor('admin'), {
      brand: v.brand,
      name: v.campaign_name,
      product: v.amazon_product,
      startsOn: v.starts,
      endsOn: v.ends || undefined,
    });
  });
}

/** Deactivate or reactivate someone's account (admins, brand users, creators). */
export async function setUserActive(f: Fields): Promise<Answer> {
  const schema = z.object({ user: uuid, active: z.enum(['true', 'false']).transform((x) => x === 'true') });
  return runAction('setUserActive', schema, f, async (v) => {
    await access.setUserActive(await requireActor('admin'), v.user, v.active);
  });
}

/** Mark a creator inactive (they can't sign in; figures and statements stay) or active again. */
export async function setCreatorActive(f: Fields): Promise<Answer> {
  const schema = z.object({ creator: uuid, active: z.enum(['true', 'false']).transform((x) => x === 'true') });
  return runAction('setCreatorActive', schema, f, async (v) => {
    await access.setCreatorActive(await requireActor('admin'), v.creator, v.active);
  });
}

/** Take a creator off a campaign: their links on it end, and no retainer from it from then. */
export async function removeFromCampaign(f: Fields): Promise<Answer> {
  const schema = z.object({ campaign: uuid, creator: uuid });
  return runAction('removeFromCampaign', schema, f, async (v) => {
    await access.removeFromCampaign(await requireActor('admin'), v.campaign, v.creator);
  });
}

/** Rename a brand (name and its two-letter tile). */
export async function updateBrand(f: Fields): Promise<Answer> {
  const schema = z.object({
    brand: uuid,
    brand_name: text(120, 'Enter the brand’s name.'),
    initials: z.string().trim().max(4).default(''),
  });
  return runAction('updateBrand', schema, f, async (v) => {
    await records.updateBrand(await requireActor('admin'), v.brand, { name: v.brand_name, initials: v.initials });
  });
}

/** Archive a brand, or restore an archived one. */
export async function setBrandArchived(f: Fields): Promise<Answer> {
  const schema = z.object({ brand: uuid, archived: z.enum(['true', 'false']).transform((x) => x === 'true') });
  return runAction('setBrandArchived', schema, f, async (v) => {
    await records.setBrandArchived(await requireActor('admin'), v.brand, v.archived);
  });
}

/** Edit a campaign: name, product details and photo, dates, and the brief creators see. do's, don'ts and what to
    post arrive one per line. */
export async function updateCampaign(f: Fields): Promise<Answer> {
  const multi = z.string().max(6000).default('');
  const schema = z.object({
    campaign: uuid,
    campaign_name: text(120, 'Name the campaign.'),
    product_name: z.string().trim().max(200).default(''),
    product_line: z.string().trim().max(200).default(''),
    amazon_product: z.string().trim().max(500).default(''),
    image: z.string().trim().max(600).default(''),
    starts: isoDate,
    ends: z.union([isoDate, z.literal('')]).optional(),
    brief: z.string().max(4000, 'Keep the brief under 4,000 characters.').default(''),
    dos: multi,
    donts: multi,
    deliverables: multi,
  });
  return runAction('updateCampaign', schema, f, async (v) => {
    const split = (t: string) => t.split(/\r?\n/);
    await records.updateCampaign(await requireActor('admin'), v.campaign, {
      name: v.campaign_name,
      productName: v.product_name,
      productLine: v.product_line,
      product: v.amazon_product,
      image: v.image,
      startsOn: v.starts,
      endsOn: v.ends || null,
      brief: v.brief,
      dos: split(v.dos),
      donts: split(v.donts),
      deliverables: split(v.deliverables),
    });
  });
}

/** End a campaign today, archive it, or reopen it. */
export async function setCampaignState(f: Fields): Promise<Answer> {
  const schema = z.object({ campaign: uuid, state: z.enum(['end', 'archive', 'reopen']) });
  return runAction('setCampaignState', schema, f, async (v) => {
    await records.setCampaignState(await requireActor('admin'), v.campaign, v.state);
  });
}

/* ---- campaign invites ---- */
/** Answers with what really happened: people already on the campaign get no second invite. */
export async function inviteCreators(f: Fields): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const schema = z.object({
    campaign: uuid,
    creators: list(uuid).pipe(
      z.array(uuid).min(1, 'Pick at least one creator.').max(500, 'Invite up to 500 at a time.'),
    ),
    rate_manychat: percentBps,
    rate_link_in_bio: percentBps,
    rate_facebook_bio_button: percentBps,
    rate_manychat_growth: percentBps.optional(),
    monthly_retainer: z.union([z.literal(''), dollarsCents]).optional(),
    message: z.string().trim().max(500, 'Keep the message under 500 characters.').optional(),
  });
  return runAction('inviteCreators', schema, f, async (v) => {
    const retainer = typeof v.monthly_retainer === 'number' ? v.monthly_retainer : 0;
    if (retainer < 0) throw new ActionError('The retainer can’t be negative.');
    const { sent, skipped } = await inviteCreatorsToCampaign(await requireActor('admin'), v.campaign, v.creators, {
      rates: {
        manychat: v.rate_manychat,
        linkInBio: v.rate_link_in_bio,
        fbBio: v.rate_facebook_bio_button,
        growth: v.rate_manychat_growth ?? v.rate_manychat,
      },
      retainerCents: retainer,
      message: v.message || null,
    });
    const went = sent === 1 ? '1 invite sent' : sent + ' invites sent';
    const not = skipped === 1 ? '1 is already on it or inactive' : skipped + ' are already on it or inactive';
    if (!sent) throw new ActionError('No invites sent: ' + not + '.', 'conflict');
    return { message: skipped ? went + '; ' + not : went };
  });
}

/* ---- commission rules ---- */
/** `until`: the day a rule already set for later takes over, if there is one */
export async function saveCommissionRule(
  f: Fields,
): Promise<{ ok: true; until: string | null } | { ok: false; error: string }> {
  const schema = z.object({
    target: z.enum(['creator', 'brand', 'campaign']),
    brand_id: z.string().min(1, 'Choose a creator first.').pipe(uuid),
    campaign_id: uuid.optional(),
    creator_id: uuid.optional(),
    rate_manychat: percentBps,
    rate_link_in_bio: percentBps,
    rate_facebook_bio_button: percentBps,
    rate_manychat_growth: percentBps.optional(),
    retainer: dollarsCents,
    effective_from: isoDate,
  });
  return runAction('saveCommissionRule', schema, f, async (v) => {
    if (v.retainer < 0) throw new ActionError('The retainer can’t be negative.');
    if (v.target === 'campaign' && !v.campaign_id) throw new ActionError('Choose the campaign.');
    if (v.target === 'creator' && !v.creator_id) throw new ActionError('Choose the creator.');
    const { until } = await saveRule(await requireActor('admin'), {
      target: v.target,
      brandId: v.brand_id,
      campaignId: v.campaign_id,
      creatorId: v.creator_id,
      manychat: v.rate_manychat,
      linkInBio: v.rate_link_in_bio,
      fbBio: v.rate_facebook_bio_button,
      growth: v.rate_manychat_growth ?? v.rate_manychat,
      retainerCents: v.retainer,
      effectiveFrom: v.effective_from,
    });
    return { until };
  });
}

/* ---- money settings ---- */
export async function saveMoneySettings(f: Fields): Promise<Answer> {
  const schema = z.object({
    base: z.enum(['promoted', 'total'], 'Choose which sales commission is paid on.'),
    lock_after_days: z.coerce
      .number()
      .int('Use a whole number of days.')
      .min(0, 'Use 0 to 60 days.')
      .max(60, 'Use 0 to 60 days.'),
    timezone: z.string().trim().min(1, 'Choose a timezone.').max(64),
  });
  return runAction('saveMoneySettings', schema, f, async (v) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: v.timezone });
    } catch {
      throw new ActionError('Use a timezone like UTC or America/Los_Angeles.');
    }
    await platform.saveMoneySettings(await requireActor('admin'), {
      base: v.base,
      lockAfterDays: v.lock_after_days,
      timezone: v.timezone,
    });
  });
}

/* ---- platform settings ---- */
const hex = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #0E1752.')
  .transform((v) => v.toUpperCase());

export async function saveWhiteLabel(f: Fields): Promise<Answer> {
  const schema = z.object({
    product_name: text(60, 'Enter the product name.'),
    short_name: text(12, 'Enter a short name of up to 12 characters.'),
    main_colour: hex,
    accent_colour: hex,
    logo_file: z.string().trim().max(200).optional(),
  });
  return runAction('saveWhiteLabel', schema, f, async (v) => {
    const actor = await requireActor('admin');
    const { getSetting } = await import('@/lib/server/settings');
    const current = await getSetting('white-label');
    await platform.saveWhiteLabel(actor, {
      productName: v.product_name,
      shortName: v.short_name,
      main: v.main_colour,
      accent: v.accent_colour,
      logoFile: v.logo_file || current.logoFile,
    });
  });
}

export async function saveDiscordSettings(f: Fields): Promise<Answer> {
  const schema = z.object({
    discord_webhook_url: z.string().trim().max(300).optional(),
    on_application: checkbox,
    on_step: checkbox,
    /** absent (an older page): keep the saved choice */
    on_sync_fail: z.union([checkbox, z.undefined()]).optional(),
  });
  return runAction('saveDiscordSettings', schema, f, async (v) => {
    // an untouched field holds the masked URL ("...••••"): keep the saved one
    const webhook =
      v.discord_webhook_url === undefined || v.discord_webhook_url.includes('••') ? undefined : v.discord_webhook_url;
    await platform.saveDiscord(await requireActor('admin'), {
      webhook,
      onApplication: v.on_application,
      onStep: v.on_step,
      onSyncFail: f.on_sync_fail === undefined ? undefined : v.on_sync_fail,
    });
  });
}

/** "Send a test event" to the subscription endpoint, now; answers what happened as a sentence. */
export async function sendWebhookTest(
  _f: Fields,
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  return runAction('sendWebhookTest', z.object({}), {}, async () => {
    const actor = await requireActor('admin');
    await limit('webhook-test:' + actor.userId, 10, 10 * 60);
    const { sendTestEvent } = await import('@/lib/server/webhooks');
    return { message: await sendTestEvent() };
  });
}

export async function sendDiscordTest(_f: Fields): Promise<Answer> {
  return runAction('sendDiscordTest', z.object({}), {}, async () => {
    const actor = await requireActor('admin');
    await limit('discord-test:' + actor.userId, 5, 10 * 60);
    await platform.testDiscord();
  });
}

export async function saveSubscriptionEndpoint(f: Fields): Promise<Answer> {
  const schema = z.object({ subscription_endpoint_url: z.string().trim().max(500, 'That URL is too long.') });
  return runAction('saveSubscriptionEndpoint', schema, f, async (v) => {
    await platform.saveSubscriptionEndpoint(await requireActor('admin'), v.subscription_endpoint_url);
  });
}

export async function saveSyncAlerts(f: Fields): Promise<Answer> {
  const schema = z.object({
    alert_recipients: z
      .string()
      .max(2000)
      .transform((v) =>
        v
          .split(/[\s,;]+/)
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean),
      )
      .pipe(z.array(z.email('One of those isn’t an email address.')).max(20, 'Up to 20 people.')),
    // the switch: missing means on, as before the switch was sent
    alert_enabled: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v !== 'false'),
  });
  return runAction('saveSyncAlerts', schema, f, async (v) => {
    await platform.saveSyncAlerts(await requireActor('admin'), v.alert_recipients, v.alert_enabled);
  });
}

/* ---- brand API keys (shown once) ---- */
export async function createApiKey(
  f: Fields,
): Promise<{ ok: true; key: string; prefix: string; name: string; brand: string } | { ok: false; error: string }> {
  const schema = z.object({
    brand: text(200, 'Choose the brand.'),
    name: text(60, 'Name the key, so you know what uses it.'),
  });
  return runAction('createApiKey', schema, f, async (v) =>
    keys.createApiKey(await requireActor('admin', 'brand'), v.brand, v.name),
  );
}

export async function revokeApiKey(f: Fields): Promise<Answer> {
  return runAction('revokeApiKey', byId, f, async ({ id }) => {
    await keys.revokeApiKey(await requireActor('admin', 'brand'), id);
  });
}

/* ---- reusable campaign invite links ---- */
export async function listInviteLinksFor(
  f: Fields,
): Promise<{ ok: true; links: InviteLink[] } | { ok: false; error: string }> {
  return runAction('listInviteLinksFor', z.object({ campaign: uuid }), f, async (v) => {
    await requireActor('admin');
    return { links: await links.listCampaignInviteLinks(v.campaign) };
  });
}

export async function createInviteLink(
  f: Fields,
): Promise<{ ok: true; link: InviteLink } | { ok: false; error: string }> {
  const schema = z.object({
    campaign: uuid,
    cap: z.coerce
      .number()
      .int('Use a whole number.')
      .min(1, 'Use a cap from 1 to 500.')
      .max(500, 'Use a cap from 1 to 500.'),
    expires: isoDate,
    template: z.string().trim().max(200).default(''),
    rate_manychat: percentBps,
    rate_link_in_bio: percentBps,
    rate_facebook_bio_button: percentBps,
    rate_manychat_growth: percentBps.optional(),
    retainer: z.union([z.literal(''), dollarsCents]).optional(),
  });
  return runAction('createInviteLink', schema, f, async (v) => {
    const retainer = typeof v.retainer === 'number' ? v.retainer : 0;
    if (retainer < 0) throw new ActionError('The retainer can’t be negative.');
    const link = await links.createInviteLink(await requireActor('admin'), v.campaign, {
      cap: v.cap,
      expiresAt: new Date(v.expires + 'T23:59:59Z'),
      template: v.template,
      rates: {
        manychat: v.rate_manychat,
        linkInBio: v.rate_link_in_bio,
        fbBio: v.rate_facebook_bio_button,
        growth: v.rate_manychat_growth ?? v.rate_manychat,
      },
      retainerCents: retainer,
    });
    return { link };
  });
}

export async function revokeInviteLink(f: Fields): Promise<Answer> {
  return runAction('revokeInviteLink', byId, f, async ({ id }) => {
    await links.revokeInviteLink(await requireActor('admin'), id);
  });
}
