/* AIC Creator Platform: the root layout. One stylesheet for every route, the self-hosted fonts preloaded, the
   favicons, and the one-line head script: `js` gates every hidden start state, and `is-loading` holds the Home
   sequence until the hero lifts it (only Home has the hero, so only Home gets the flag; with reduced motion,
   never). The route group layouts add the chrome. */
import type { Metadata, Viewport } from 'next';
import { preload } from 'react-dom';
import { ToastProvider } from '@/components/providers/ToastProvider';
import { SITE_URL } from '@/lib/site';
import './globals.css';
import './styles/shell.css';
import './styles/fixes.css';
import './styles/parts.css';
import './styles/money.css';
import './styles/creator.css';
import './styles/media.css';
import './styles/simple.css';
import './styles/simple-admin.css';
import './styles/simple-creator.css';
import './styles/creator-ops.css';
import './styles/figures.css';
import './styles/access.css';
import './styles/dark.css';
import './styles/theme.css';

export const metadata: Metadata = {
  /* image and page addresses in metadata resolve against this, so the social card's image is a full URL */
  metadataBase: new URL(SITE_URL),
  icons: {
    icon: [
      { url: '/brand/favicon.ico', sizes: '48x48' },
      { url: '/brand/favicon-32.png', type: 'image/png', sizes: '32x32' },
    ],
    apple: '/brand/apple-touch-icon.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

/* Runs before first paint, so nothing flashes before hydration: `js` turns on the reveal start states, and on Home
   (with motion allowed) `is-loading` holds the load sequence until the hero lifts it. It also drops comments and
   blank text from <head>: Netlify inserts a comment and a line break there on *.netlify.app pages, React can't match
   them, and every page then fails hydration (error 418). Next's own head has neither, so nothing real is removed.
   Dark mode is the default for the signed-in app (data-theme="dark" in the markup; dark.css only applies on pages
   with the app's top bar, so Home, the public pages and the forms keep their own design); the script's first step
   switches to light before paint when the person chose light (cookie aic_theme), so neither theme flashes. */
const HEAD_SCRIPT =
  "if(/(?:^|; )aic_theme=light(?:;|$)/.test(document.cookie))document.documentElement.setAttribute('data-theme','light');" +
  "document.documentElement.className+=' js'+(location.pathname==='/'&&!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches)?' is-loading':'');" +
  'for(var n=document.head.firstChild,x;n;n=x){x=n.nextSibling;if(n.nodeType===8||(n.nodeType===3&&!n.nodeValue.trim()))n.remove()}';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  preload('/fonts/host-grotesk-latin-wght.woff2', { as: 'font', type: 'font/woff2', crossOrigin: '' });
  preload('/fonts/montserrat-latin-wght.woff2', { as: 'font', type: 'font/woff2', crossOrigin: '' });
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: HEAD_SCRIPT }} />
      </head>
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
