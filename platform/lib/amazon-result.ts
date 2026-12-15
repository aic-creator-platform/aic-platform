/* AIC Creator Platform: what each ?amazon= answer from the Amazon Ads callback (app/api/amazon/callback) says, on
   brand settings and in brand onboarding. A fixed list: raw error text is never shown. */

/** the connect attempts that didn't finish: onboarding stays on its Connect step for these */
export const AMAZON_NOT_CONNECTED = [
  'no-profile',
  'advertiser-taken',
  'denied',
  'expired',
  'failed',
  'error',
  'busy',
] as const;

export function amazonResultText(result: string, brand: string): string | null {
  switch (result) {
    case 'connected':
      return 'Amazon Ads is connected. Tracking links and the first sync are on their way.';
    case 'choose-profile':
      return 'Amazon Ads is connected. Choose the advertiser profile that runs ' + brand + '.';
    case 'no-profile':
      return (
        'Amazon Ads is connected, but that Amazon account has no advertiser profile AIC can use. Reconnect with the account that runs ' +
        brand +
        "'s ads."
      );
    case 'advertiser-taken':
      return (
        'That Amazon advertiser is already connected to another brand on AIC. Connect the Amazon account that runs ' +
        brand +
        '.'
      );
    case 'denied':
      return 'Amazon Ads was not connected: access was declined on Amazon’s page.';
    case 'expired':
      return 'That took too long, so Amazon Ads was not connected. Try again.';
    case 'failed':
      return 'Amazon didn’t confirm the connection. Try again in a moment.';
    case 'busy':
      return 'Too many tries. Wait a few minutes and try again.';
    case 'error':
      return 'Amazon Ads couldn’t be connected from that link. Try again from here.';
    default:
      return null;
  }
}
