'use server';
/* AIC Creator Platform: connecting and disconnecting Amazon Ads, choosing the advertiser profile, "Retry now" for the
   sync, the CSV import fallback, and the publisher per placement. The work is in lib/server/amazon; each action here
   checks the fields (Zod), who is asking (brand users for their own brand, admins for any) and answers through
   runAction. Every change is audited in its own transaction. */
import { cookies } from 'next/headers';
import { and, inArray, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import { amazonConnections, PLACEMENTS } from '@/db/schema';
import { queueBrandLinks } from '@/lib/server/amazon/jobs';
import { list, runAction, uuid, type Answer } from '@/lib/server/action';
import { audit } from '@/lib/server/audit';
import { disconnect, queueRetry, saveProfile, startConnect } from '@/lib/server/amazon/connect';
import {
  CSV_MAX_BYTES,
  CsvImportError,
  importReport,
  importTags,
  previewTags,
  type ReportImportResult,
  type TagPreviewRow,
} from '@/lib/server/amazon/csv-import';
import type { Placement } from '@/lib/server/amazon/client';
import { listPublishers } from '@/lib/server/amazon/links';
import { stateCookieName, stateCookieOptions } from '@/lib/server/amazon/state';
import { db } from '@/lib/server/db';
import { limit } from '@/lib/server/limits';
import { getSetting, saveSetting } from '@/lib/server/settings';
import { ActionError, activeBrandId, assertBrand, clientIp, requireActor, type Viewer } from '@/lib/server/viewer';
import type { Fields } from './types';

/** an optional brand id: brand users may leave it out (the brand they're viewing); admins must send it */
const brandField = z.preprocess((v) => (v === '' ? undefined : v), uuid.optional());

async function brandFor(v: Viewer, brandId: string | undefined): Promise<string> {
  const id = brandId ?? (v.role === 'brand' ? await activeBrandId(v) : null);
  if (!id) throw new ActionError('Choose a brand first.');
  assertBrand(v, id);
  return id;
}

/** Start connecting Amazon Ads. Answers the URL to send the browser to (Amazon's consent page; in mock mode our own
    callback). The state cookie is set on this answer. */
export async function connectAmazonAds(f: Fields): Promise<Answer<{ url: string }>> {
  const schema = z.object({
    brand_id: brandField,
    return_to: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['settings', 'onboarding']).optional()),
  });
  return runAction('connectAmazonAds', schema, f, async (input) => {
    const v = await requireActor('admin', 'brand');
    const brandId = await brandFor(v, input.brand_id);
    const started = await startConnect(v, brandId, input.return_to ?? 'settings', { ip: await clientIp() });
    (await cookies()).set(stateCookieName(), started.cookieValue, stateCookieOptions(started.maxAgeSec));
    return { url: started.url };
  });
}

/** Save the advertiser profile the person picked from the connected account's list, and the advertiser in it that
    runs the brand (`advertiser`, required when the profile lists several; listProfilesFor gives the choices). */
export async function saveAdvertiserProfile(f: Fields): Promise<
  Answer<{
    profile: { id: string; name: string; countryCode: string };
    advertiser: { id: string; name: string };
  }>
> {
  const schema = z.object({
    brand_id: brandField,
    advertiser_profile: z
      .string()
      .trim()
      .regex(/^\d{1,20}$/, 'Choose an advertiser profile.'),
    advertiser: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9_.:-]{1,64}$/, 'Choose the advertiser that runs this brand.')
        .optional(),
    ),
  });
  return runAction('saveAdvertiserProfile', schema, f, async (input) => {
    const v = await requireActor('admin', 'brand');
    const brandId = await brandFor(v, input.brand_id);
    const { profile, advertiser } = await saveProfile(v, brandId, input.advertiser_profile, input.advertiser, {
      ip: await clientIp(),
    });
    return {
      profile: { id: profile.profileId, name: profile.name, countryCode: profile.countryCode },
      advertiser: { id: advertiser.id, name: advertiser.name },
    };
  });
}

/** Disconnect Amazon Ads: the tokens are deleted and syncing stops. Answers OK when already disconnected. */
export async function disconnectAmazonAds(f: Fields): Promise<Answer> {
  return runAction('disconnectAmazonAds', z.object({ brand_id: brandField }), f, async (input) => {
    const v = await requireActor('admin', 'brand');
    const brandId = await brandFor(v, input.brand_id);
    await disconnect(v, brandId, { ip: await clientIp() });
  });
}

/** "Retry now": queue a sync for the brand. The scheduler runs it within a few minutes. */
export async function retrySync(f: Fields): Promise<Answer<{ queued: true }>> {
  return runAction('retrySync', z.object({ brand_id: brandField }), f, async (input) => {
    const v = await requireActor('admin', 'brand');
    const brandId = await brandFor(v, input.brand_id);
    await queueRetry(v, brandId, { ip: await clientIp() });
    return { queued: true as const };
  });
}

const assignment = z
  .string()
  .regex(
    new RegExp(`^\\d{1,6}\\|[0-9a-fA-F-]{36}\\|[0-9a-fA-F-]{36}\\|(${PLACEMENTS.join('|')})$`),
    'Assign each tag to a campaign, a creator and a placement.',
  )
  .transform((s) => {
    const [line, campaignId, creatorId, placement] = s.split('|');
    return { line: Number(line), campaignId, creatorId, placement: placement as Placement };
  })
  .refine((a) => uuid.safeParse(a.campaignId).success && uuid.safeParse(a.creatorId).success, {
    message: 'Assign each tag to a campaign, a creator and a placement.',
  });

/** The CSV fallback (admins only). kind 'tags': preview answers the parsed tags; commit saves the assigned ones
    (`assign`: "<line>|<campaignId>|<creatorId>|<placement>", one per tag). kind 'report': preview answers the counts;
    commit saves the figures. */
export async function importAmazonCsv(
  f: Fields,
): Promise<Answer<{ tags?: TagPreviewRow[]; created?: number; skipped?: number; report?: ReportImportResult }>> {
  const schema = z.object({
    brand_id: uuid,
    kind: z.enum(['tags', 'report'], 'Choose what the file holds.'),
    step: z.enum(['preview', 'commit']).default('preview'),
    csv: z
      .string()
      .min(1, 'Choose a CSV file.')
      .max(CSV_MAX_BYTES, 'The file is too large. Split it and import each part.'),
    assign: list(assignment).pipe(z.array(z.any()).max(5000, 'Too many tags in one import.')),
  });
  return runAction('importAmazonCsv', schema, f, async (input) => {
    const v = await requireActor('admin');
    assertBrand(v, input.brand_id);
    await limit('amazon-csv:' + v.userId, 30, 60 * 60);
    const ip = await clientIp();
    try {
      if (input.kind === 'tags') {
        if (input.step === 'preview') return { tags: await previewTags(input.brand_id, input.csv) };
        return await importTags(v, input.brand_id, input.csv, input.assign, { ip });
      }
      return { report: await importReport(v, input.brand_id, input.csv, { commit: input.step === 'commit', ip }) };
    } catch (err) {
      if (err instanceof CsvImportError) {
        const more = err.problems.length > 3 ? ` (${err.problems.length} problems in all.)` : '';
        throw new ActionError(err.problems.slice(0, 3).join(' ') + more);
      }
      throw err;
    }
  });
}

const publisherField = z.preprocess(
  (v) => (v === undefined ? '' : v),
  z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{0,64}$/, 'Choose a publisher from the list.'),
);

/** Admins: the Amazon Attribution publisher each placement's links are tagged to. */
export async function saveAmazonPublishers(f: Fields): Promise<Answer> {
  const schema = z.object({
    publisher_manychat: publisherField,
    publisher_link_in_bio: publisherField,
    publisher_facebook_bio_button: publisherField,
    publisher_manychat_growth: publisherField,
  });
  return runAction('saveAmazonPublishers', schema, f, async (input) => {
    const v = await requireActor('admin');
    const chosen = {
      manychat: input.publisher_manychat,
      'link-in-bio': input.publisher_link_in_bio,
      'facebook-bio-button': input.publisher_facebook_bio_button,
      'manychat-growth': input.publisher_manychat_growth,
    };
    const known = await listPublishers().catch(() => []);
    if (known.length) {
      for (const id of Object.values(chosen)) {
        if (id && !known.some((p) => p.id === id)) throw new ActionError('Choose a publisher from the list.');
      }
    }
    const before = await getSetting('amazon');
    // every connected brand's waiting links are made now, not at the next daily sweep
    const connected = await db()
      .select({ brandId: amazonConnections.brandId })
      .from(amazonConnections)
      .where(and(inArray(amazonConnections.status, ['connected', 'failed']), isNotNull(amazonConnections.profileId)));
    await db().transaction(async (tx) => {
      await saveSetting(tx, 'amazon', { publishers: chosen }, { userId: v.userId });
      for (const { brandId } of connected) await queueBrandLinks(tx, brandId);
      await audit(
        tx,
        v,
        {
          action: 'setting.update',
          entityType: 'platform_setting',
          entityId: 'amazon',
          before: { publishers: before.publishers },
          after: { publishers: chosen },
        },
        await clientIp(),
      );
    });
  });
}
