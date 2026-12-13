/* AIC Creator Platform: the 404 inside a role's own shell. app/admin, app/brand and app/creator each render
   it from their not-found.tsx, so an unknown address keeps the top bar, the section tabs and search. */
import { Icon } from '@/components/ui/Icon';
import type { Role } from '@/lib/auth';
import { HOME } from '@/lib/auth';

const HOME_LABEL: Record<Role, string> = { admin: 'Go to Overview', brand: 'Go to Overview', creator: 'Go to Home' };
const LOOK_FOR: Record<Role, string> = {
  admin: 'a brand, creator or campaign',
  brand: 'a campaign or creator',
  creator: 'a campaign or link',
};

export function AppNotFound({ role }: { role: Role }) {
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      {/* the tab's title, written here: Next reads `metadata` only from the root not-found.tsx, so the one in each
          area's not-found.tsx never reached the page, and the tab had no title. React moves this into <head>. */}
      <title>{"We couldn't find that page: AIC Creator Platform"}</title>
      <div className="t-app">
        <div className="o-appCol o-appMissing">
          <p className="o-appMissing__code">404</p>
          <h1 className="u-title">We couldn&apos;t find that page</h1>
          <p className="o-appMissing__lead">The link may be wrong, or the page has moved.</p>
          <div className="o-appMissing__acts">
            <a className="a-button -primary" href={HOME[role]}>
              {HOME_LABEL[role]}
              <Icon name="i-arrow" className="a-svg a-button__arrow" />
            </a>
          </div>
          <p className="o-appMissing__hint">
            Looking for {LOOK_FOR[role]}?{' '}
            {role === 'creator' ? (
              'Your campaigns, links and statements are in the tabs above.'
            ) : (
              <>
                Search from the top bar, or press <kbd>Ctrl</kbd> <kbd>K</kbd>.
              </>
            )}
          </p>
        </div>
      </div>
    </main>
  );
}
