/* AIC Creator Platform: what each ?meta=<status> from the Instagram/Facebook callback means for the creator, on
   Accounts (a toast) and in onboarding (a note above the form). Plain data, safe on the server and the client. */

/** what ?meta=<status> from the callback says, as a toast */
export const META_STATUS: Record<string, string> = {
  connected: 'Connected. Your accounts are updating; figures show within a few minutes.',
  'no-accounts':
    "That login didn't give AIC any accounts to read. Instagram needs a Creator or Business account; Facebook needs a Page you manage.",
  'no-instagram':
    'Your Facebook Page is connected, but no Instagram account came with it. To track Instagram, switch it to a Creator or Business account, link it to your Facebook Page, then connect again and tick it.',
  'missing-permissions':
    'AIC needs to read your Pages and their posts. Connect again and leave every permission switched on.',
  'account-taken': 'That account is already connected by another creator on AIC. Message the AIC team if it’s yours.',
  unavailable: 'Connecting Instagram and Facebook isn’t open yet. Try again soon.',
  denied: 'Nothing was connected. You can try again any time.',
  expired: 'That took too long. Start again.',
  busy: 'Too many tries. Wait a few minutes, then try again.',
  failed: 'Instagram or Facebook didn’t finish the sign in. Try again.',
  error: 'Something went wrong. Try again.',
};
