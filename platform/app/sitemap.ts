/* AIC Creator Platform: sitemap.xml, the public pages only. */
import type { MetadataRoute } from 'next';
import { PUBLIC_PAGES, SITE_URL } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PAGES.map((path) => ({
    url: SITE_URL + (path === '/' ? '' : path),
    changeFrequency: path === '/' ? 'weekly' : 'monthly',
    priority: path === '/' ? 1 : path === '/terms' || path === '/privacy' ? 0.3 : 0.7,
  }));
}
