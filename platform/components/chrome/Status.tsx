'use client';
/* AIC Creator Platform: two small pieces of the app chrome that follow the screen.
   SyncSlot: the top bar's sync line says "Syncing" while a Retry now runs on the screen.
   AdminViewBanner: an admin looking at a brand's screens sees the banner, on every page of it. */
import type { ReactNode } from 'react';
import { useSyncRetry } from '@/components/providers/ChromeProvider';
import { useSession } from '@/components/session/useSession';

export function SyncSlot({ className, href, children }: { className: string; href: string; children: ReactNode }) {
  const { syncing } = useSyncRetry();
  return (
    <a className={className} href={href}>
      {syncing ? (
        <>
          <i className="a-live" aria-hidden="true" />
          <span className="is-syncing">Syncing</span>
        </>
      ) : (
        children
      )}
    </a>
  );
}

export function AdminViewBanner({ children }: { children: ReactNode }) {
  const me = useSession('brand');
  return (
    <div className="m-adminView" hidden={me.role !== 'admin'}>
      {children}
    </div>
  );
}
