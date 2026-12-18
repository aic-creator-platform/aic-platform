/* AIC Creator Platform: the admin chrome. One navy bar: the switcher (all brands, any brand or
   campaign, with search), search in the middle (Ctrl K), then sync state, notifications and account. Under it one
   row of section tabs; a section with several pages adds a light row of sub tabs above the page. The sidebar and
   its drawer are gone, so the content takes the full width. */
import { AppColours, AppWordmark } from './AppBrand';
import { MeAvatar, MeName, MeSub } from '@/components/session/Me';
import { Icon } from '@/components/ui/Icon';
import { ROUTES } from '@/lib/routes';
import type { AdminChromeData, SearchIndex } from '@/lib/types';
import { Suggestions, Wordmark } from './ChromeParts';
import { adminTabs } from './nav';
import { Bell, NoteLists } from './Notifications';
import { AppTop, Panel, PanelScrim, PanelTrigger } from './Panels';
import { SearchPanelBody } from './SearchPanel';
import { SearchHotkey, SectionTabs, SubTabs } from './SectionTabs';
import { SpaceSwitcher } from './SpaceSwitcher';
import { Sprite } from './Sprite';
import { SyncSlot } from './Status';
import { ThemeSwitch } from '@/components/ui/ThemeSwitch';

const SEARCH = 'Search brands, creators, campaigns and links';

export function AdminChrome({ search, chrome }: { search: SearchIndex; chrome: AdminChromeData }) {
  const tabs = adminTabs({ applications: chrome.counts.applications, requests: chrome.counts.requests });
  return (
    <>
      <Sprite />
      <a className="a-skip" href="#main">
        Skip to content
      </a>
      <AppTop>
        <div className="o-bar">
          <AppWordmark href={ROUTES.admin} className="o-bar__mark" />
          <AppColours />
          <span className="o-bar__sep" aria-hidden="true" />
          <SpaceSwitcher
            initials="AB"
            name="All brands"
            role="Admin"
            items={[
              {
                group: 'Workspace',
                label: 'All brands',
                sub: chrome.counts.brands + ' brands',
                href: ROUTES.admin,
                on: true,
              },
              ...chrome.brands.map((b) => ({ group: 'Brands', label: b.name, href: b.href })),
              ...chrome.campaigns.map((c) => ({
                group: 'Campaigns',
                label: c.name,
                sub: c.brand + ', ' + c.status.toLowerCase(),
                href: c.href,
              })),
            ]}
            add={{ label: 'Add brand', href: ROUTES.adminBrands + '#add-brand' }}
          />
          <PanelTrigger panel="panel-search" className="o-bar__search">
            <Icon name="i-search" />
            <span className="o-bar__searchText">{SEARCH}</span>
            <kbd className="o-bar__kbd" aria-hidden="true">
              Ctrl K
            </kbd>
          </PanelTrigger>
          <div className="o-bar__end">
            {chrome.failedSyncs > 0 ? (
              <SyncSlot className="o-bar__sync -fail" href={ROUTES.adminSync}>
                <span className="a-status -fail">Failed</span>
                <span className="o-bar__syncText">
                  {chrome.failedSyncs === 1 ? '1 sync failed' : chrome.failedSyncs + ' syncs failed'}
                </span>
              </SyncSlot>
            ) : (
              <SyncSlot className="o-bar__sync" href={ROUTES.adminSync}>
                <i className="a-live" aria-hidden="true" />
                {/* true however many brands have connected Amazon ("All brands synced" wasn't, before any had) */}
                <span className="o-bar__syncText">No failed syncs</span>
              </SyncSlot>
            )}
            <Bell notes={chrome.notes} />
            <PanelTrigger panel="panel-account" className="o-bar__me" aria-label="Your account">
              <MeAvatar
                role="admin"
                photoClass="a-avatar"
                initialsClass="a-initials -lg"
                sizes="32px"
                loading="eager"
              />
            </PanelTrigger>
          </div>
        </div>
        <SectionTabs tabs={tabs} home={ROUTES.admin} />
        {/* admin search panel */}
        <Panel id="panel-search" title="Search" className="-search">
          <SearchPanelBody index={search} placeholder={SEARCH}>
            <p className="m-search__line">
              Type a brand, a creator&apos;s name, handle or email, a campaign or a link.
            </p>
            <Suggestions groups={chrome.suggest} />
          </SearchPanelBody>
        </Panel>
        <Panel id="panel-notes" title="Notifications" className="-notes">
          <NoteLists notes={chrome.notes} />
        </Panel>
        <Panel id="panel-account" title="Your account" className="-account">
          <div className="m-account__who">
            <MeAvatar role="admin" photoClass="a-avatar" initialsClass="a-initials -xl" sizes="40px" />
            <p>
              <MeName role="admin" />
              <small>
                <MeSub role="admin" />
              </small>
            </p>
          </div>
          <ul className="m-account__list">
            <li>
              <a className="m-account__row" href={ROUTES.adminUsers}>
                Users and roles
              </a>
            </li>
            <li>
              <a className="m-account__row" href={ROUTES.adminSettings}>
                Settings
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
      </AppTop>
      <SubTabs tabs={tabs} home={ROUTES.admin} />
      <SearchHotkey />
      <PanelScrim />
    </>
  );
}
