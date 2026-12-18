/* AIC Creator Platform: the Home hero: one sale's life, from a copied link to a locked statement, in three live AIC
   windows at three depths threaded by one 14-day bar; then the counter strip. */
import { Img } from '@/components/media/Img';
import { Icon } from '@/components/ui/Icon';
import { LineChart } from '@/components/ui/LineChart';
import { MidTrunc } from '@/components/ui/MidTrunc';
import { Money } from '@/components/ui/Money';
import { count, dollars, moneyText, monthOnly, sum } from '@/lib/format';
import { CounterStrip } from './CounterStrip';
import { HeroThread } from './HeroThread';
import type { HomeData } from './homeData';
import { HomeLoad } from './HomeLoad';

export function HomeHero({ d }: { d: HomeData }) {
  return (
    <section className="o-homeHero" aria-labelledby="hero-title">
      <HomeLoad />
      <div className="u-container">
        <div className="o-homeHero__text">
          <h1 className="o-homeHero__title" id="hero-title">
            <span className="o-homeHero__row -light">
              <span className="o-homeHero__rowIn">Creator sales on Amazon,</span>
            </span>{' '}
            <span className="o-homeHero__row -stress">
              <span className="o-homeHero__rowIn">tracked to the payout</span>
            </span>
          </h1>
          <p className="o-homeHero__lead u-lead">
            A tracking link for every creator, campaign and placement. Amazon sales sync on their own, and every monthly
            statement shows what is final and what is still settling.
          </p>
          <div className="o-homeHero__ctas">
            <a className="a-button -primary" href="/request-access">
              Request access
              <Icon name="i-arrow" className="a-svg a-button__arrow" />
            </a>
            <a className="a-button -ghost" href="/apply">
              Apply as a creator
            </a>
          </div>
        </div>
        {/* ---- hero panel: three live AIC windows at three depths, threaded by one 14-day bar ---- */}
        <div className="m-heroPanel">
          <p className="sr-only">
            A look inside AIC: a creator copies her ManyChat link, a shopper&apos;s purchase is attributed on day 3 of
            its 14 day window, the brand&apos;s overview counts final sales, and the creator&apos;s October statement is
            locked.
          </p>
          <div className="m-heroPanel__stage" aria-hidden="true">
            <div className="m-heroWin u-onLight m-heroBrowser">
              <div className="m-heroBrowser__bar u-onNavy">
                {/* eslint-disable-next-line @next/next/no-img-element -- a fixed-size mark or avatar with its own srcset; images are unoptimized (next.config.ts) */}
                <img
                  className="a-mark"
                  src="/brand/aic-mark-64.webp"
                  srcSet="/brand/aic-mark-64.webp 1x, /brand/aic-mark-128.webp 2x, /brand/aic-mark-256.webp 3x"
                  width="64"
                  height="64"
                  alt=""
                  decoding="async"
                />
                <b>Overview</b>
                <span>{d.brand.name}</span>
                <span className="m-heroBrowser__sync">
                  <i className="a-live" />
                  {'Synced ' + d.brand.lastSyncAgo}
                </span>
              </div>
              <div className="m-heroBrowser__body">
                <div className="m-heroBrowser__side u-onNavy">
                  <span className="m-heroBrowser__nav is-on">
                    <svg className="a-svg">
                      <use href="#i-home" />
                    </svg>
                    Overview
                  </span>
                  <span className="m-heroBrowser__nav">
                    <svg className="a-svg">
                      <use href="#i-flag" />
                    </svg>
                    Campaigns
                  </span>
                  <span className="m-heroBrowser__nav">
                    <svg className="a-svg">
                      <use href="#i-users" />
                    </svg>
                    Creators
                  </span>
                  <span className="m-heroBrowser__nav">
                    <svg className="a-svg">
                      <use href="#i-split" />
                    </svg>
                    Placements
                  </span>
                  <span className="m-heroBrowser__nav">
                    <svg className="a-svg">
                      <use href="#i-link" />
                    </svg>
                    Tracking links
                  </span>
                  <span className="m-heroBrowser__nav">
                    <svg className="a-svg">
                      <use href="#i-file" />
                    </svg>
                    Reports
                  </span>
                </div>
                <div className="m-heroBrowser__main">
                  <p className="m-heroBrowser__label">Final sales from creators</p>
                  <p className="m-heroBrowser__fig a-amount">
                    <Money v={d.sales.fin} />
                  </p>
                  <p className="m-heroBrowser__more">
                    <span className="a-amount -settling">
                      <Money v={d.sales.set} />
                    </span>
                    {' more is still settling'}
                  </p>
                  <div className="m-heroBrowser__tiles">
                    <div className="m-heroBrowser__tile is-on">
                      <p>Clicks</p>
                      <b>{count(d.clicks.fin + d.clicks.set)}</b>
                    </div>
                    <div className="m-heroBrowser__tile">
                      <p>Purchases</p>
                      <b>{count(d.buys.fin)}</b>
                    </div>
                    <div className="m-heroBrowser__tile">
                      <p>Sales</p>
                      <b>{'$' + count(d.sales.fin)}</b>
                    </div>
                  </div>
                  <LineChart className="m-heroBrowser__chart" id="hb" values={d.series.clicks} top={4} stretch />
                </div>
              </div>
            </div>
            <div className="m-heroWin u-onLight m-heroCreator">
              <p className="m-heroWin__cap u-caps">Invite accepted</p>
              <div className="m-heroCreator__who">
                <Img
                  src="creators/creator-gimbal-grey.jpg"
                  alt=""
                  className="m-heroCreator__photo"
                  sizes="88px"
                  loading="eager"
                  fetchPriority="high"
                />
                <div>
                  <p className="m-heroCreator__name">{d.me.name}</p>
                  <p className="m-heroCreator__handle">
                    {'@' + d.me.handle}
                    <span className="m-heroCreator__count">{d.me.accounts[0].followers}</span>
                  </p>
                  <span className="a-status -confirmed">{'Joined ' + d.live.campaign}</span>
                </div>
              </div>
              <div className="m-heroCreator__link">
                <p className="m-heroCreator__linkLabel">
                  <span>{d.place + ' link, ' + d.live.brand}</span>
                  <span>{d.saleLink.rate + '%'}</span>
                </p>
                <div className="m-heroCreator__field">
                  <MidTrunc className="m-heroCreator__url" start={d.shown.start} end={d.shown.end} />
                  <span className="m-heroCopy">
                    <span className="m-heroCopy__label -copy">
                      <svg className="a-svg">
                        <use href="#i-copy" />
                      </svg>
                      Copy
                    </span>
                    <span className="m-heroCopy__label -done">
                      <svg className="a-svg">
                        <use href="#i-check" />
                      </svg>
                      Copied
                    </span>
                  </span>
                </div>
              </div>
            </div>
            <HeroThread />
            <div className="m-heroWin u-onLight m-heroSale">
              <p className="m-heroWin__cap u-caps">Purchase attributed</p>
              <div className="m-heroSale__row">
                <Img src={d.show.sale.photo} alt="" className="a-thumb" sizes="44px" />
                <p className="m-heroSale__what">
                  {d.show.sale.product}
                  <small>{d.show.sale.units + ' units through ' + d.place}</small>
                </p>
                <span className="m-heroSale__amt a-amount -settling">
                  <Money v={d.show.sale.amount} />
                </span>
              </div>
              <div className="m-heroSale__foot">
                <span>{'Clicked ' + d.show.sale.clickedOn + ', day ' + d.show.sale.day + ' of 14'}</span>
              </div>
            </div>
            <div className="m-heroWin u-onLight m-heroStmt">
              <p className="m-heroWin__cap u-caps">{monthOnly(d.oct.month) + ' statement'}</p>
              <p className="m-heroStmt__line">
                <span>Commission</span>
                <span className="a-amount">
                  <Money v={sum(d.oct.lines.map((l) => l.amount))} />
                </span>
              </p>
              <p className="m-heroStmt__line">
                <span>Refund adjustment</span>
                <span className="a-amount -neg">
                  <Money v={d.octRefund} />
                </span>
              </p>
              <p className="m-heroStmt__line">
                <span>Retainer</span>
                <span className="a-amount">
                  <Money v={d.oct.retainer!} />
                </span>
              </p>
              <p className="m-heroStmt__total">
                <span className="a-amount">
                  <Money v={d.oct.total} />
                </span>
                <span className="m-heroLock">
                  <span className="a-status -final">Final</span>
                  <span className="a-status -locked">
                    <svg className="a-svg">
                      <use href="#i-lock" />
                    </svg>
                    Locked
                  </span>
                </span>
              </p>
            </div>
            <div className="m-heroWin u-onLight m-heroPhone">
              <div className="m-heroPhone__top u-onNavy">
                <span className="a-wordmark">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a fixed-size mark or avatar with its own srcset; images are unoptimized (next.config.ts) */}
                  <img
                    className="a-wordmark__mark"
                    src="/brand/aic-mark-64.webp"
                    srcSet="/brand/aic-mark-64.webp 1x, /brand/aic-mark-128.webp 2x, /brand/aic-mark-256.webp 3x"
                    width="64"
                    height="64"
                    alt=""
                    decoding="async"
                  />
                  <span className="a-wordmark__name">AIC</span>
                </span>
                <Img src="creators/creator-gimbal-grey-square.jpg" alt="" className="a-avatar" sizes="26px" />
              </div>
              <div className="m-heroPhone__body">
                <p className="m-heroPhone__hi">{'Hi ' + d.me.firstName}</p>
                <div className="m-heroPhone__sale">
                  <p className="m-heroWin__cap u-caps">Purchase attributed</p>
                  <div className="m-heroSale__row">
                    <Img src={d.show.sale.photo} alt="" className="a-thumb" sizes="36px" />
                    <p className="m-heroSale__what">
                      {d.show.sale.product}
                      <small>{d.ofSale}</small>
                    </p>
                    <span className="m-heroSale__amt a-amount -settling">
                      <Money v={d.saleCommission} />
                    </span>
                  </div>
                  <div className="m-heroSale__foot">
                    <span>{'Day ' + d.show.sale.day + ' of 14'}</span>
                  </div>
                </div>
                <div className="m-heroPhone__list">
                  <div className="m-heroPhone__row">
                    <span className="m-heroPhone__what">{monthOnly(d.oct.month) + ' statement'}</span>
                    <span className="m-heroLock">
                      <span className="a-status -final">Final</span>
                      <span className="a-status -locked">
                        <svg className="a-svg">
                          <use href="#i-lock" />
                        </svg>
                        Locked
                      </span>
                    </span>
                    <small>{'One refund adjustment, ' + moneyText(d.octRefund)}</small>
                  </div>
                  <div className="m-heroPhone__row">
                    <span className="m-heroPhone__what">{monthOnly(d.nov.month) + ' statement'}</span>
                    <span className="a-status -settling">Settling</span>
                    <small>{'Ready to lock after ' + d.nov.lockAfter}</small>
                  </div>
                </div>
                <div className="m-heroPhone__earn">
                  <p>Earned so far, last 30 days</p>
                  <b className="a-amount">
                    <Money v={d.earn.total} />
                  </b>
                  <p>
                    <span className="a-amount -settling">
                      <Money v={d.earn.settling} />
                    </span>
                    {' still settling'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      {/* ---- counter strip: fixed on the first screen, docks here. Illustration figures, labelled as such: never
           shown as AIC's live totals ---- */}
      <CounterStrip>
        <div className="o-counterStrip__row u-container">
          <span className="o-counterStrip__label">An example program</span>
          <span className="o-counterStrip__item">
            Creators onboarded <b>{count(d.show.platform.creators)}</b>
          </span>
          <span className="o-counterStrip__item">
            Clicks, last 30 days <b>{count(d.show.platform.clicks)}</b>
          </span>
          <span className="o-counterStrip__item">
            Sales attributed <b>{dollars(d.show.platform.sales)}</b>
          </span>
          <span className="o-counterStrip__item">
            Statements locked <b>{count(d.show.platform.statementsLocked)}</b>
          </span>
        </div>
      </CounterStrip>
    </section>
  );
}
