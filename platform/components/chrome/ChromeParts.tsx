/* AIC Creator Platform: pieces every chrome repeats: the wordmark and the suggested results search
   shows before anything is typed (filled from lib/data/chrome.ts). */
import type { SuggestGroup } from '@/lib/types';

const MARK_SRCSET = '/brand/aic-mark-64.webp 1x, /brand/aic-mark-128.webp 2x, /brand/aic-mark-256.webp 3x';

/** the AIC mark and name; `full` adds "Creator Platform" as visible text, otherwise it is read but not shown.
    `name` and `product`: the white-label short and full names (the signed-in app's top bar) */
export function Wordmark({
  href,
  className,
  full = true,
  name = 'AIC',
  product = 'AIC Creator Platform',
}: {
  href: string;
  className?: string;
  full?: boolean;
  name?: string;
  product?: string;
}) {
  const rest = product.startsWith(name) ? product.slice(name.length).trim() : product;
  return (
    <a className={'a-wordmark' + (className ? ' ' + className : '')} href={href}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed-size mark or avatar with its own srcset; images are unoptimized (next.config.ts) */}
      <img
        className="a-wordmark__mark"
        src="/brand/aic-mark-64.webp"
        srcSet={MARK_SRCSET}
        width="64"
        height="64"
        alt=""
        decoding="async"
      />
      <span className="a-wordmark__name">{name}</span>
      {full ? (
        <span className="a-wordmark__sub">{rest}</span>
      ) : rest ? (
        <span className="sr-only">{' ' + rest}</span>
      ) : null}
    </a>
  );
}

const LIGHT_SRCSET =
  '/brand/aic-mark-light-64.webp 1x, /brand/aic-mark-light-128.webp 2x, /brand/aic-mark-light-256.webp 3x';

/** the mark on a surface that turns white in the light theme: the glow version in dark, the crisp one in light */
export function ThemedMark({ className = 'a-mark' }: { className?: string }) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed-size mark with its own srcset; images are unoptimized (next.config.ts) */}
      <img
        className={className + ' a-markOnDark'}
        src="/brand/aic-mark-64.webp"
        srcSet={MARK_SRCSET}
        width="64"
        height="64"
        alt=""
        decoding="async"
      />
      {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
      <img
        className={className + ' a-markOnLight'}
        src="/brand/aic-mark-light-64.webp"
        srcSet={LIGHT_SRCSET}
        width="64"
        height="64"
        alt=""
        decoding="async"
      />
    </>
  );
}

export function Suggestions({ groups }: { groups: SuggestGroup[] }) {
  return (
    <>
      {groups.map((g) => [
        <p className="m-search__group" key={g.label + ':h'}>
          {g.label}
        </p>,
        <ul className="m-search__list" key={g.label}>
          {g.items.map((i) => (
            <li key={i.href + i.title}>
              <a className="m-search__item" href={i.href}>
                <span>{i.title}</span>
                <small>{i.sub}</small>
              </a>
            </li>
          ))}
        </ul>,
      ])}
    </>
  );
}
