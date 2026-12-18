import type { Metadata } from 'next';
import { CampaignMedia } from '@/components/media/CampaignMedia';
import { CampaignHead } from '@/components/partials/CampaignHead';
import { QuietTable } from '@/components/table/QuietTable';
import { brandCreatorSheet } from '@/components/table/sheets';
import { HashView, HashViews } from '@/components/ui/HashViews';
import { Tab, TabPanel, Tabs } from '@/components/ui/Tabs';
import { packMedia, type MediaData } from '@/lib/media';
import {
  getBrand,
  getMediaData,
  listCampaignDetails,
  listCampaignCreators,
  listCampaignLinks,
  listCampaignPlacements,
  listCampaignProducts,
  listCampaigns,
} from '@/lib/data';
import type { BrandCampaignDetail } from '@/lib/data/brand';
import { pageBrand } from '../_components/pageBrand';

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBrand(await pageBrand());
  return {
    title: 'Campaigns, ' + brand.name + ': AIC Creator Platform',
    description: brand.name + "'s campaigns, creators and sales.",
    robots: { index: false },
  };
}

const PLACEMENT_COLS =
  'Placement:lead|Clicks:num|Purchases:num|Final sales:money|Settling:settle|Sales per click:money';
const CREATOR_COLS =
  'Creator:person|Placements:places|Clicks:num|Purchases:num|Final sales:money|Settling:settle|Form:form';
const LINK_COLS = 'Creator:lead|Placement:text|Link:link|Clicks:num|Purchases:num|Final sales:money';

/** the placements tab's note while a campaign is younger than the 14-day window */
function finalNote(c: BrandCampaignDetail): string | undefined {
  if (!c.finalSoFar) return undefined;
  return 'Sales per click counts final sales only, and only ' + c.finalSoFar.join(' and ') + ' are final so far.';
}

/** one campaign's detail: its head, then Creators, Media, Placements and Tracking links tabs. `p` names the ids. */
async function CampaignView({ c, p, media }: { media: MediaData; c: BrandCampaignDetail; p: string }) {
  const [creators, placements, links, sheet] = await Promise.all([
    listCampaignCreators(c.campaignId),
    listCampaignPlacements(c.campaignId),
    listCampaignLinks(c.campaignId),
    brandCreatorSheet(c.name),
  ]);
  const t = (k: string) => 't-' + p + k;
  return (
    <HashView name={c.id}>
      <CampaignHead c={c} />
      <Tabs ids={[t('c'), t('m'), t('p'), t('l')]} hash={false}>
        <div className="m-tabs" role="tablist" aria-label={c.name}>
          <Tab id={t('c')} panel={'p-' + p + 'c'} className="m-tabs__tab">
            Creators
          </Tab>
          <Tab id={t('m')} panel={'p-' + p + 'm'} className="m-tabs__tab">
            Media
          </Tab>
          <Tab id={t('p')} panel={'p-' + p + 'p'} className="m-tabs__tab">
            Placements
          </Tab>
          <Tab id={t('l')} panel={'p-' + p + 'l'} className="m-tabs__tab">
            Tracking links
          </Tab>
        </div>
        <TabPanel className="m-tabPanel" id={'p-' + p + 'c'} tab={t('c')}>
          <QuietTable
            data={creators}
            label={c.name + ' creators'}
            sub="Handle"
            avatar="portrait"
            sheet={sheet}
            cards="Creator|Final sales|Settling"
            cols={CREATOR_COLS}
            caption={creators.rows.length ? creators.note : 'No creators have joined ' + c.name + ' yet.'}
          />
        </TabPanel>
        <TabPanel className="m-tabPanel" id={'p-' + p + 'm'} tab={t('m')}>
          {/* this campaign's posts only: every campaign tab would otherwise carry the brand's whole set */}
          <CampaignMedia
            data={packMedia({ ...media, posts: media.posts.filter((x) => x.campaign === c.name) })}
            campaign={c.name}
          />
        </TabPanel>
        <TabPanel className="m-tabPanel" id={'p-' + p + 'p'} tab={t('p')}>
          <QuietTable
            data={placements}
            label={c.name + ' placements'}
            caption={
              placements.rows.length ? finalNote(c) : 'Placements show here once creators share their tracking links.'
            }
            cols={PLACEMENT_COLS}
          />
        </TabPanel>
        <TabPanel className="m-tabPanel" id={'p-' + p + 'l'} tab={t('l')}>
          <QuietTable
            data={links}
            label={c.name + ' tracking links'}
            pageSize={20}
            cols={LINK_COLS}
            caption={
              links.rows.length ? undefined : 'Tracking links are made when creators join and Amazon Ads is connected.'
            }
          />
        </TabPanel>
      </Tabs>
    </HashView>
  );
}

export default async function Page() {
  const brandId = await pageBrand('/brand/campaigns');
  const [campaigns, products, details, media] = await Promise.all([
    listCampaigns(brandId),
    listCampaignProducts(brandId),
    listCampaignDetails(brandId),
    getMediaData(brandId),
  ]);
  return (
    <main className="o-appMain" id="main" tabIndex={-1}>
      <div className="t-app t-brandCampaigns">
        <div className="o-appCol">
          <HashViews names={details.map((c) => c.id)}>
            <HashView name="list" fallback>
              <div className="o-pageHead">
                <h1 className="u-title">Campaigns</h1>
              </div>
              <div className="m-gapS" />
              {/* each row opens its campaign; at 390 the rows stack as cards */}
              <div className="m-campList">
                <QuietTable
                  data={campaigns}
                  label="Campaigns"
                  rowid="1"
                  hash
                  join={{ data: products, match: 'Campaign', photo: 'Photo', line: 'Product line' }}
                  thumbsizes="(max-width: 640px) 40px, (max-width: 1024px) 44px, 380px"
                  unit="Creators> creators"
                  arialabel="[Campaign], [Status], [Creators] creators, [Dates], final sales [Final sales], [Settling] settling"
                  cols="Campaign:lead|Creators:num|Dates:meta|Final sales:money|Settling:settle|Status:pill"
                  caption={
                    campaigns.rows.length
                      ? undefined
                      : 'No campaigns yet. The AIC team sets up your first campaign with you.'
                  }
                />
              </div>
            </HashView>
            {details.map((c, i) => (
              <CampaignView key={c.campaignId} media={media} c={c} p={'k' + i} />
            ))}
          </HashViews>
        </div>
      </div>
    </main>
  );
}
