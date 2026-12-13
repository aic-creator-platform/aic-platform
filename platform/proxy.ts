/* AIC Creator Platform: a fast first check for /admin, /brand and /creator. Runs before those requests.
   - No session cookie at all: straight to /sign-in?next=<the path asked for>, without touching the database.
   - Otherwise the request goes on, and the area's layout checks the session and the role on the server
     (lib/server/viewer.ts requireArea): that check is the one that counts. This one only saves a round trip, and
     it can't be fooled into letting anyone in, because letting a request through grants nothing.
   Files are never guarded: public/brand/ holds the logo and favicons, so any path that ends in a file extension
   passes straight through. On Cloudflare Workers (live) OpenNext bundles it into the Worker and it runs there too. */
import { getSessionCookie } from 'better-auth/cookies';
import { NextResponse, type NextRequest } from 'next/server';
import { areaOf } from '@/lib/auth';

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (/\.[a-z0-9]+$/i.test(pathname)) return NextResponse.next();
  if (!areaOf(pathname)) return NextResponse.next();
  if (!getSessionCookie(request, { cookiePrefix: 'aic' })) {
    const to = new URL('/sign-in', request.url);
    to.searchParams.set('next', pathname + search);
    return NextResponse.redirect(to);
  }
  // pass the path on, so a page that sends someone to sign in (an expired session) can bring them back to it
  const h = new Headers(request.headers);
  h.set('x-aic-path', pathname + search);
  return NextResponse.next({ request: { headers: h } });
}

export const config = {
  /* the role areas; proxy() lets any path with a file extension through (public/brand/ logos and icons) */
  matcher: ['/admin/:path*', '/brand/:path*', '/creator/:path*'],
};
