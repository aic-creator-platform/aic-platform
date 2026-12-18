/* AIC Creator Platform: the white-label settings (Settings, White-label) in the signed-in app: the product's short
   name in the top bar's wordmark, and its two colours. The accent replaces the electric blue in both themes; the
   main colour replaces the navy in the light theme (the dark theme's own pills stay readable on its navy). With the
   settings left as they are, nothing changes. */
import { getSetting } from '@/lib/server/settings';
import { Wordmark } from './ChromeParts';

const DEFAULT = { shortName: 'AIC', main: '#0E1752', accent: '#1093FF' };
const hex = (v: string) => (/^#[0-9A-Fa-f]{6}$/.test(v) ? v : null);

/** the top bar's wordmark, with the white-label short name */
export async function AppWordmark({ href, className }: { href: string; className?: string }) {
  const wl = await getSetting('white-label');
  return (
    <Wordmark
      href={href}
      className={className}
      full={false}
      name={wl.shortName || DEFAULT.shortName}
      product={wl.productName}
    />
  );
}

/** the white-label colours as the app's colour variables (nothing when they're the defaults) */
export async function AppColours() {
  const wl = await getSetting('white-label');
  const accent = hex(wl.accent);
  const main = hex(wl.main);
  const rules = [
    accent && accent.toUpperCase() !== DEFAULT.accent ? `:root{--c-accent:${accent}}` : '',
    main && main.toUpperCase() !== DEFAULT.main ? `:root[data-theme='light']{--c-deep:${main}}` : '',
  ].join('');
  return rules ? <style>{rules}</style> : null;
}
