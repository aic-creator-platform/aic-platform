/* AIC Creator Platform: roles, and where each lands. Shared by the browser and the server; holds nothing secret.
   Who is signed in is decided on the server only (lib/server/viewer.ts, from the Better Auth session).
   roleForEmail is the stand-in rule the remaining stand-in data uses to name people (lib/data/accounts.ts); it
   decides no access. */

export type Role = 'admin' | 'brand' | 'creator';

export const HOME: Record<Role, string> = {
  admin: '/admin',
  brand: '/brand',
  creator: '/creator',
};

export const ROLES: Role[] = ['admin', 'brand', 'creator'];

export function isRole(v: string | undefined | null): v is Role {
  return v === 'admin' || v === 'brand' || v === 'creator';
}

export function roleForEmail(email: string): Role {
  const e = email.trim().toLowerCase();
  if (/@aic\.example$/.test(e)) return 'admin';
  if (/@[a-z]+\.example$/.test(e) && !/@mail\.example$/.test(e)) return 'brand';
  return 'creator';
}

/** the role area a path belongs to (/admin, /brand, /creator and everything under them), or null */
export function areaOf(path: string): Role | null {
  const m = /^\/(admin|brand|creator)(?:\/|$|\?|#)/.exec(path);
  return m ? (m[1] as Role) : null;
}

/** which areas a role may open: admins also see a brand's screens (the "as admin" view from Brand detail) */
export function mayOpen(role: Role, area: Role): boolean {
  return role === area || (role === 'admin' && area === 'brand');
}

/** where sign in goes: `next` when it is a path inside this app the role may open, otherwise the role's home */
export function landingFor(role: Role, next: string | null | undefined): string {
  // only a plain path on this site: no control characters (browsers drop tabs and newlines, so "/\t/evil.example"
  // would become "//evil.example"), no backslashes, no scheme-relative "//"
  if (!next || /[\u0000-\u001f\u007f\\]/.test(next) || !next.startsWith('/') || next.startsWith('//')) {
    return HOME[role];
  }
  let path: string;
  try {
    const u = new URL(next, 'http://aic.invalid');
    if (u.origin !== 'http://aic.invalid') return HOME[role];
    path = u.pathname + u.search + u.hash;
    // "/.//evil.example" only becomes "//evil.example" once it is tidied
    if (path.startsWith('//')) return HOME[role];
  } catch {
    return HOME[role];
  }
  const area = areaOf(path);
  if (area && !mayOpen(role, area)) return HOME[role];
  if (!area && /^\/(sign-in|sign-out)/.test(path)) return HOME[role];
  return path;
}

/** the toast a role's home shows after proxy.ts turned someone away (?denied=1&for=<area>) */
export const DENIED: Record<Role, string> = {
  admin: 'That page is for AIC admins only.',
  brand: 'That page is for brand teams only.',
  creator: 'That page is for creators only.',
};
