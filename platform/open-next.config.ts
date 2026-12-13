/* OpenNext's build settings for Cloudflare Workers. Pages are either rendered per request or prerendered at build
   time and never revalidated, so the prerendered ones are served straight from the Worker's static assets: no R2
   bucket or KV store is needed. */
import { defineCloudflareConfig } from '@opennextjs/cloudflare';
import staticAssetsIncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache';

export default defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
});
