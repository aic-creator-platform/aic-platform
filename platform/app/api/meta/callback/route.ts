/* AIC Creator Platform: GET /api/meta/callback, the redirect URI registered in the Meta app for both Facebook Login
   and Instagram login (https://app.aicattribution.com/api/meta/callback and the staging twin).

   1. The person must still be signed in, as a creator.
   2. The state Meta returns must match the nonce in this browser's state cookie, and the cookie's HMAC must match
      this session; the cookie is cleared on every answer, so a state works once.
   3. Meta's error ends there: the person saying no (access_denied, or Instagram's user_denied) as 'denied', anything
      else as 'failed'.
   4. Otherwise the code is exchanged and the login saved (lib/server/meta/connect.ts).
   The creator goes back to Accounts or onboarding with ?meta=<status>: connected, no-accounts, account-taken,
   unavailable, denied, expired, failed, error. No raw error text is reflected, and no Referer is sent, so the code
   in this URL doesn't travel on. */
import { cookies } from 'next/headers';
import { HOME } from '@/lib/auth';
import { completeConnect, recordConnectResult, returnPath, type ConnectStatus } from '@/lib/server/meta/connect';
import { stateCookieHeader, stateCookieName, verifyState } from '@/lib/server/meta/state';
import { ActionError, clientIp, getViewer } from '@/lib/server/viewer';

export const dynamic = 'force-dynamic';

const withStatus = (path: string, status: string) => path + (path.includes('?') ? '&' : '?') + 'meta=' + status;

export async function GET(request: Request) {
  const go = (location: string) =>
    new Response(null, {
      status: 303,
      headers: {
        Location: location,
        'Set-Cookie': stateCookieHeader('', 0),
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
    });

  const v = await getViewer();
  if (!v) return go('/sign-in');
  if (v.role !== 'creator') return go(HOME[v.role]);

  const params = new URL(request.url).searchParams;
  const check = await verifyState({
    cookieValue: (await cookies()).get(stateCookieName())?.value,
    state: params.get('state'),
    sessionId: v.sessionId,
  });
  const ip = await clientIp();
  if (!check.ok) {
    const status = check.reason === 'missing' || check.reason === 'expired' ? 'expired' : 'error';
    await recordConnectResult(v, null, status, ip);
    return go(withStatus(returnPath(check.returnTo), status));
  }
  // every outcome is recorded (audit log, "meta.connect_result"), so failed connects can be traced
  const back = async (status: ConnectStatus, metaError?: string) => {
    await recordConnectResult(v, check.kind, status, ip, metaError);
    return go(withStatus(returnPath(check.returnTo), status));
  };

  const error = params.get('error') ?? params.get('error_reason');
  if (error) {
    if (error === 'access_denied' || error === 'user_denied') return back('denied', error);
    console.warn('[meta] consent came back with error ' + JSON.stringify(error.replace(/[^a-z_]/gi, '').slice(0, 40)));
    return back('failed', error);
  }
  // Instagram appends "#_" to the code; anything else unexpected is refused
  const code = (params.get('code') ?? '').replace(/#_$/, '');
  if (!/^[A-Za-z0-9._~+/=-]{8,2048}$/.test(code)) return back('failed');

  try {
    return back(await completeConnect(v, check.kind, code, { ip }));
  } catch (err) {
    if (err instanceof ActionError) return back('error');
    console.error('[meta] completing consent failed: ' + (err instanceof Error ? err.name : 'unknown'));
    return back('failed');
  }
}
