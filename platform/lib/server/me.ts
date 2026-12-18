/* AIC Creator Platform: the signed-in person as the chrome and Profile show them (the Account shape the session hooks
   hand to the browser). Only what the screens need: no ids beyond the URL slugs, nothing secret. */
import 'server-only';
import { eq } from 'drizzle-orm';
import { brands, creators } from '@/db/schema';
import type { Account } from '@/lib/data/accounts';
import { db } from './db';
import { activeBrandId, type Viewer } from './viewer';

export function initialsOf(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

export async function accountOf(v: Viewer): Promise<Account> {
  const base: Account = { email: v.email, name: v.name, initials: initialsOf(v.name), role: v.role };
  if (v.role === 'creator' && v.creatorId) {
    const [c] = await db()
      .select({ slug: creators.slug, name: creators.name, handle: creators.handle, photoKey: creators.photoKey })
      .from(creators)
      .where(eq(creators.id, v.creatorId))
      .limit(1);
    // a creator's name is the one on their creator record: what they save on Profile, and what AIC and brands see
    if (c)
      return {
        ...base,
        name: c.name,
        initials: initialsOf(c.name),
        creatorId: c.slug,
        handle: c.handle ?? undefined,
        photo: c.photoKey ?? undefined,
      };
  }
  if (v.role === 'brand') {
    const id = await activeBrandId(v);
    if (id) {
      const [b] = await db()
        .select({ slug: brands.slug, name: brands.name })
        .from(brands)
        .where(eq(brands.id, id))
        .limit(1);
      if (b) return { ...base, brandId: b.slug, brand: b.name };
    }
  }
  return base;
}
