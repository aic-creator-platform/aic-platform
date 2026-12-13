/* AIC Creator Platform: the site's public address, for the things that must name it in full: the social card image
   (Facebook, LinkedIn and X ignore a relative one), robots.txt and the sitemap. APP_URL when the build has it
   (staging, local); the Cloudflare build doesn't, so live falls back to its own address. */
export const SITE_URL = (process.env.APP_URL || 'https://app.aicattribution.com').replace(/\/+$/, '');

/** the social card every public page shares: 1200 by 630 */
export const OG_IMAGE = { url: '/images/og/og-home.jpg', width: 1200, height: 630, alt: 'AIC Creator Platform' };

/** the public pages search engines may list */
export const PUBLIC_PAGES = ['/', '/how-it-works', '/request-access', '/apply', '/terms', '/privacy'] as const;
