/* AIC Creator Platform: the creator chrome. One bar: the mark alone at the left, then sync state,
   notifications and the account, which carries the creator's name and photo; the section tabs under it on wider screens. Phones keep the bottom tab bar, the
   audit's favourite mobile pattern. */
import { AppColours, AppWordmark } from './AppBrand';
import { MeAvatar, MeName, MeSub } from '@/components/session/Me';
import { ROUTES } from '@/lib/routes';
import type { CreatorChromeData } from '@/lib/types';
import { Wordmark } from './ChromeParts';
import { CREATOR_TABS } from './nav';
import { Bell, NoteLists } from './Notifications';
import { AppTop, Panel, PanelScrim, PanelTrigger } from './Panels';
import { BottomTabs, SectionTabs } from './SectionTabs';
import { Sprite } from './Sprite';
import { ThemeSwitch } from '@/components/ui/ThemeSwitch';

export function CreatorChrome({ chrome }: { chrome: CreatorChromeData }) {
  return (
    <>
      <Sprite />
      <a className="a-skip" href="#main">
        Skip to content
      </a>
      <AppTop>
        <div className="o-bar">
          <AppWordmark href={ROUTES.creator} className="o-bar__mark" />
          <AppColours />
          <div className="o-bar__end">
            <span className="o-bar__sync">
              <i className="a-live" aria-hidden="true" />
              <span className="o-bar__syncText">
                {'Links live, ' + (chrome.syncedAgo === 'never' ? 'not synced yet' : 'synced ' + chrome.syncedAgo)}
              </span>
            </span>
            <Bell notes={chrome.notes} />
            <PanelTrigger panel="panel-account" className="o-bar__me -named" aria-label="Your account">
              <span className="o-bar__meText" aria-hidden="true">
                <span className="o-bar__meName">{chrome.me.name}</span>
                <span className="o-bar__meRole">Creator</span>
              </span>
              <MeAvatar
                role="creator"
                photoClass="a-avatar"
                initialsClass="a-initials -lg"
                sizes="32px"
                loading="eager"
              />
            </PanelTrigger>
          </div>
        </div>
        <div className="o-tabs__wide">
          <SectionTabs tabs={CREATOR_TABS} home={ROUTES.creator} />
        </div>
        {/* creator home notifications panel */}
        <Panel id="panel-notes" title="Notifications" className="-notes">
          <NoteLists notes={chrome.notes} />
        </Panel>
        <Panel id="panel-account" title="Your account" className="-account">
          <div className="m-account__who">
            <MeAvatar role="creator" photoClass="a-avatar" initialsClass="a-initials -xl" sizes="40px" />
            <p>
              <MeName role="creator" />
              <small>
                <MeSub role="creator" />
              </small>
            </p>
          </div>
          <ul className="m-account__list">
            <li>
              <a className="m-account__row" href={ROUTES.creatorProfile}>
                Your profile
              </a>
            </li>
            <li>
              <a className="m-account__row" href={ROUTES.creatorProfile + '#payout'}>
                Payout details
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
      <PanelScrim />
      <BottomTabs tabs={CREATOR_TABS} home={ROUTES.creator} />
    </>
  );
}
