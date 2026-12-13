/* AIC Creator Platform: robots.txt. The public pages are open to search engines; the signed-in areas and the API
   are not crawled (they only answer signed-in people anyway). The logo and favicons under /brand/ stay crawlable:
   search results show the favicon only when crawlers may fetch it. Any copy that isn't live (staging, local) asks
   not to be crawled at all. */
import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

export default function robots(): MetadataRoute.Robots {
  if (SITE_URL !== 'https://app.aicattribution.com') return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: {
      userAgent: '*',
      allow: ['/', '/brand/*.ico', '/brand/*.png', '/brand/*.webp'],
      disallow: ['/admin', '/brand', '/creator', '/api/', '/view-brand', '/signed-in', '/sign-out'],
    },
    sitemap: SITE_URL + '/sitemap.xml',
  };
}
