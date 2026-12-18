/* AIC Creator Platform: the brand chrome. One navy bar: the brand's name, search in the middle
   (Ctrl K), then sync state, the date range, notifications and account. Under it the section tabs; Links adds sub
   tabs for tracking links and placements. The admin-view banner sits above the bar when an admin looks in. */
import { AppColours, AppWordmark } from './AppBrand';
import { MeAvatar, MeName, MeSub } from '@/components/session/Me';
import { Icon } from '@/components/ui/Icon';
import { ROUTES } from '@/lib/routes';
import type { BrandChromeData, SearchIndex } from '@/lib/types';
import { Suggestions, Wordmark } from './ChromeParts';
import { BRAND_TABS } from './nav';
import { Bell, NoteLists } from './Notifications';
import { AppTop, Panel, PanelScrim, PanelTrigger } from './Panels';
import { RangeOptions, TopBarRange } from './RangePanel';
import { SearchPanelBody } from './SearchPanel';
import { SearchHotkey, SectionTabs, SubTabs } from './SectionTabs';
import { SpaceName } from './SpaceSwitcher';
import { Sprite } from './Sprite';
import { AdminViewBanner } from './Status';
import { ThemeSwitch } from '@/components/ui/ThemeSwitch';

const SEARCH = 'Search creators, campaigns and links';

export function BrandChrome({ search, chrome }: { search: SearchIndex; chrome: BrandChromeData }) {
  const d = chrome.days;
  return (
    <>
      <Sprite />
      <a className="a-skip" href="#main">
        Skip to content
      </a>
      <AdminViewBanner>
        <p>{"You're viewing " + chrome.brand.name + ' as an admin.'}</p>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- plain anchor on purpose: going back to the admin side loads its own chrome */}
        <a className="a-button -secondary -sm" href="/admin/brands">
          Back to all brands
        </a>
      </AdminViewBanner>
      <AppTop>
        <div className="o-bar">
          <AppWordmark href={ROUTES.brand} className="o-bar__mark" />
          <AppColours />
          <span className="o-bar__sep" aria-hidden="true" />
          <SpaceName initials={chrome.brand.initials} name={chrome.brand.name} role="Brand" href={ROUTES.brand} />
          <PanelTrigger panel="panel-search" className="o-bar__search">
            <Icon name="i-search" />
            <span className="o-bar__searchText">{SEARCH}</span>
            <kbd className="o-bar__kbd" aria-hidden="true">
              Ctrl K
            </kbd>
          </PanelTrigger>
          <div className="o-bar__end">
            <span className="o-bar__sync">
              {/* a brand Amazon has never synced: a grey dot and plain words, not the live dot with "Synced never" */}
              <i className={chrome.syncedAgo === 'never' ? 'a-live -idle' : 'a-live'} aria-hidden="true" />
              <span className="o-bar__syncText">
                {chrome.syncedAgo === 'never' ? 'Not synced yet' : 'Synced ' + chrome.syncedAgo}
              </span>
            </span>
            <TopBarRange />
            <Bell notes={chrome.notes} />
            <PanelTrigger panel="panel-account" className="o-bar__me" aria-label="Your account">
              <MeAvatar
                role="brand"
                photoClass="a-avatar"
                initialsClass="a-initials -lg"
                sizes="32px"
                loading="eager"
              />
            </PanelTrigger>
          </div>
        </div>
        <SectionTabs tabs={BRAND_TABS} home={ROUTES.brand} />
        {/* brand overview search panel */}
        <Panel id="panel-search" title="Search" className="-search">
          <SearchPanelBody index={search} placeholder={SEARCH}>
            <p className="m-search__line">Type a creator&apos;s name or handle, a campaign or a placement.</p>
            <Suggestions groups={chrome.suggest} />
          </SearchPanelBody>
        </Panel>
        <Panel id="panel-notes" title="Notifications" className="-notes">
          <NoteLists notes={chrome.notes} />
        </Panel>
        <Panel id="panel-account" title="Your account" className="-account">
          <div className="m-account__who">
            <MeAvatar role="brand" photoClass="a-avatar" initialsClass="a-initials -xl" sizes="40px" />
            <p>
              <MeName role="brand" />
              <small>
                <MeSub role="brand" />
              </small>
            </p>
          </div>
          <ul className="m-account__list">
            <li>
              <a className="m-account__row" href={ROUTES.brandSettings}>
                Amazon connection
              </a>
            </li>
            <li>
              <a className="m-account__row" href={ROUTES.brandSettings + '#team'}>
                Team
              </a>
            </li>
            <li>
              <a className="m-account__row" href={ROUTES.brandReports}>
                Email reports
              </a>
            </li>
          </ul>
          <hr className="m-account__sep" />
          <ThemeSwitch className="m-account__row" />
          <hr className="m-account__sep" />
          <a className="m-account__row" href="/sign-out">
            Sign out
          </a>
        </Panel>
        <Panel id="panel-range" title="Date range" className="-range">
          <RangeOptions foot={'Days from ' + d[chrome.finalDays] + ' on are still settling.'} />
        </Panel>
      </AppTop>
      <SubTabs tabs={BRAND_TABS} home={ROUTES.brand} />
      <SearchHotkey />
      <PanelScrim />
    </>
  );
}

/** the three date ranges the brand screens offer, from the chrome's days */
export function brandRanges(chrome: BrandChromeData) {
  const d = chrome.days;
  const last = d[d.length - 1];
  return [7, 14, 30].map((n) => ({ days: n, label: 'Last ' + n + ' days', dates: d[d.length - n] + ' to ' + last }));
}
