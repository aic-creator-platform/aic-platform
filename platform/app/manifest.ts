/* AIC Creator Platform: the web app manifest, for "Add to Home screen" on phones. Opening the app from the home
   screen goes to /signed-in, which lands a signed-in person in their own area and anyone else on the sign-in page. */
import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'AIC Creator Platform',
    short_name: 'AIC',
    description: 'Creator sales on Amazon, tracked to the payout.',
    start_url: '/signed-in',
    display: 'standalone',
    background_color: '#060A1F',
    theme_color: '#060A1F',
    icons: [
      { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
