import type { NextConfig } from 'next';

/* AIC Creator Platform. No image optimisation (the pages keep their own picture and srcset markup) and no trailing
   slash. Security headers on every response:
   - frame-ancestors 'none' (and X-Frame-Options for old browsers): no site can frame the app (clickjacking);
   - base-uri, form-action and object-src locked to this site; a script policy with nonces comes with the move to
     Cloudflare Workers, where the inline head script gets its hash;
   - HSTS always: browsers only honour it on https responses, so local http is unaffected. (It used to depend on
     APP_URL, but headers() runs at build time and the Workers build has no APP_URL, so live shipped without it);
   - the reset page sends no Referer at all, so its ?token= never leaves the page. */
const security = [
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  async headers() {
    return [
      { source: '/:path*', headers: security },
      { source: '/reset-password', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
      { source: '/api/:path*', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
    ];
  },
};

export default nextConfig;
