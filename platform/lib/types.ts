/* AIC Creator Platform: the data the screens show.
   Two layers:
   1. Entities, one type per thing the backend stores (database rows and Amazon Ads reports map to these). Field
      names follow the README Forms table.
   2. Display shapes the screens render (TableData and the series below), built by the query functions in
      lib/data, so the pages never see raw rows. */

/* ==== Entities ==== */

export type Marketplace = 'amazon.com' | 'amazon.co.uk' | 'amazon.ca' | 'amazon.de' | string;
/** where a tracking link is used: the three a creator chooses, plus 'manychat-growth' (ManyChat growth tools), which
    comes with 'manychat' */
export type PlacementKind = 'manychat' | 'link-in-bio' | 'facebook-bio-button' | 'manychat-growth';
/** the placements a creator chooses at onboarding or applying */
export type ChosenPlacement = Exclude<PlacementKind, 'manychat-growth'>;
export type AmazonAdsState = 'connected' | 'failed' | 'not-connected' | 'invite-sent';

export interface Brand {
  id: string;
  name: string;
  /** two-letter tile in the sidebar workspace row, "HS" */
  initials: string;
  marketplace: Marketplace;
  amazonAds: AmazonAdsState;
  advertiserProfile?: string;
  lastSyncAt?: string;
}

export interface Campaign {
  id: string;
  brandId: string;
  name: string;
  amazonProduct: string;
  productLine?: string;
  startsOn: string;
  endsOn: string;
  status: 'live' | 'scheduled' | 'draft' | 'ended';
}

export interface SocialAccount {
  platform: 'Instagram' | 'Facebook';
  handle: string;
  followers: number;
}

export interface Creator {
  id: string;
  name: string;
  email: string;
  handle: string;
  status: 'active' | 'invited' | 'applied';
  accounts: SocialAccount[];
  placements: PlacementKind[];
  payoutEmail?: string;
  /** how they're paid; bank details are arranged with the AIC team, never stored here */
  payoutMethod?: 'paypal' | 'wise' | 'bank';
  /** a stock portrait under public/images/creators, until creators upload their own */
  photo?: string;
}

export interface Placement {
  id: PlacementKind;
  name: 'ManyChat' | 'Link-in-bio' | 'Facebook bio button' | 'ManyChat growth';
}

export interface CommissionRule {
  creatorId: string;
  brandId: string;
  /** percent of final sales per placement */
  rates: Record<PlacementKind, number>;
  monthlyRetainer: number;
}

export interface TrackingLink {
  id: string;
  creatorId: string;
  brandId: string;
  campaignId: string;
  placement: PlacementKind;
  /** the full Amazon Attribution URL */
  url: string;
  createdAt: string;
}

/** One day of one link (or a roll-up). Amazon reports a sale for 14 days after the click, so a day is final only
    once its window has closed; until then it is settling, on day settlingDay of 14. */
export interface DailyMetric {
  date: string;
  clicks: number;
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  unitsSold: number;
  sales: number;
  status: 'final' | 'settling';
  settlingDay?: number;
}

export interface Statement {
  id: string;
  creatorId: string;
  brandId: string;
  /** "2026-10" */
  month: string;
  commission: number;
  retainer: number;
  adjustments: number;
  total: number;
  status: 'settling' | 'pending-review' | 'approved' | 'locked' | 'paid';
}

export interface StatementLine {
  statementId: string;
  label: string;
  amount: number;
}

export interface Adjustment {
  statementId: string;
  type: 'adjustment' | 'refund';
  amount: number;
  note?: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'brand' | 'creator';
  brandId?: string;
  lastActiveAt?: string;
  status: 'active' | 'invited';
}

export interface Application {
  id: string;
  fullName: string;
  email: string;
  accounts: SocialAccount[];
  placements: PlacementKind[];
  anythingElse?: string;
  appliedAt: string;
  status: 'new' | 'under-review' | 'approved' | 'declined';
}

export interface Notification {
  id: string;
  text: string;
  href: string;
  at: string;
  unread: boolean;
}

/* ==== Display shapes (what the screens render today) ==== */

/** A table of display copy: column heads and rows of display strings ("$12,869.20, +$9,021 settling"). */
export interface TableData {
  head: string[];
  rows: string[][];
  /** a sentence under the table: what its rows can't show */
  note?: string;
}

/** Daily series for the charts, Nov 3 to Dec 2 (30 days); days from finalDays on are still settling. */
export interface DailySeries {
  days: string[];
  clicks: number[];
  sales: number[];
  /** the estimate for each settling day (length 30 - finalDays) */
  salesProjected: number[];
  finalDays: number;
}

export interface EarningsSeries {
  commission: number[];
  commissionProjected: number[];
  finalDays: number;
}

/** the overview's short key per placement (mcg: ManyChat growth; hid: links Amazon still hides, under 10 clicks) */
export type PlaceKey = 'mc' | 'mcg' | 'lib' | 'fb' | 'hid';

export interface OverviewPlacement {
  id: PlaceKey;
  name: string;
  clicks: number;
  /** the clicks on final days: final sales per click counts these */
  finClicks: number;
  fin: number;
  rep: number;
  proj: number;
}

type PerPlace = Record<PlaceKey, number>;

export interface OverviewCreator {
  n: string;
  h: string;
  img: string;
  fin: PerPlace;
  rep: PerPlace;
  proj: PerPlace;
  clk: PerPlace;
  /** purchases: final, and still settling */
  buyFin: PerPlace;
  buyRep: PerPlace;
  /** sales in as many days ending a week earlier: what was final then, and everything (the Move column) */
  thenFin: PerPlace;
  thenAll: PerPlace;
  form: Record<'all' | PlaceKey, number[]>;
}

/** Everything the brand overview shows for the days chosen: series per metric, placements, top creators. */
export interface BrandOverviewData {
  brandId: string;
  /** the first and last day, YYYY-MM-DD */
  span: { start: string; end: string };
  /** days from the last day shown to today (1: the range ends yesterday) */
  sinceEnd: number;
  /** what the changes compare with, and those days ("Oct 4 to Nov 2"; '' for no comparison) */
  compare: 'previous' | 'lastMonth' | 'none';
  compareDates: string;
  finalDays: number;
  days: string[];
  series: Record<'clicks' | 'dpv' | 'atc' | 'purchases' | 'units' | 'sales', number[]>;
  projected: Record<'dpv' | 'atc' | 'purchases' | 'units' | 'sales', number[]>;
  placements: OverviewPlacement[];
  creators: OverviewCreator[];
  /** the brand's campaigns for the filter, and the one shown (null: all of them) */
  campaigns?: { slug: string; name: string }[];
  campaign?: string | null;
  imageBase: string;
  creatorHref: string;
  csvName: string;
  /** percent change on the comparison, over final days (clicks: every day); null when there is nothing to compare */
  change: Record<'clicks' | 'dpv' | 'atc' | 'purchases' | 'units' | 'sales', number | null>;
  /** creators on the brand's campaigns */
  creatorCount: number;
  /** the six weeks of the Form column, oldest first */
  formWeeks: string[];
}

export interface SearchItem {
  group: string;
  title: string;
  sub: string;
  href: string;
  /** extra words the search matches (emails, placement names) */
  extra?: string;
}

export interface SearchIndex {
  groups: string[];
  items: SearchItem[];
  none: string;
}

export interface FeaturedCreator {
  name: string;
  role: string;
  img: string;
}

export interface ImageVariant {
  file: string;
  w: number;
}
export interface ImageEntry {
  width: number;
  height: number;
  webp: ImageVariant[];
}

/* ==== Screen shapes: the figures the page bodies show (step 8 moved them out of the page files) ==== */

/** A creator as the creator's own screens greet them. */
export interface CreatorSummary {
  id: string;
  name: string;
  firstName: string;
  handle: string;
  initials: string;
  email: string;
  payoutEmail: string;
  payoutMethod?: 'paypal' | 'wise' | 'bank';
  photo: string;
  status: Creator['status'];
  accounts: { platform: SocialAccount['platform']; handle: string; followers: string }[];
}

/** The creator earnings tile: last 30 days, commission plus this month's retainer. */
export interface CreatorEarningsSummary {
  total: number;
  commission: number;
  retainer: number;
  retainerMonth: string;
  settling: number;
}

/** One placement's commission for the creator, last 30 days; settling is the part still inside the 14-day window.
    The row with no placement holds links Amazon still hides (under 10 clicks). */
export interface CreatorPlacementEarning {
  placement: PlacementKind | null;
  clicks: number;
  /** null: no sales on it, so no rate applies yet */
  rate: number | null;
  commission: number;
  settling: number;
}

/** One campaign's tracking links as the creator copies them. */
export interface CreatorLinkGroup {
  campaignId: string;
  campaign: string;
  brand: string;
  endsOn: string;
  ended: boolean;
  links: { placement: PlacementKind; clicks: number; rate: number; url: string }[];
}

/** A brand's invite to one campaign, as the creator sees it, with the links they get on accepting. */
export interface CampaignInvite {
  brand: string;
  campaign: string;
  campaignId: string;
  product: string;
  productAlt: string;
  forName: string;
  forHandle: string;
  rates: Record<PlacementKind, number>;
  links: Record<PlacementKind, string>;
}

/** A statement as a document: commission lines by placement, retainer, adjustments, total. */
export interface StatementDoc {
  id: string;
  creatorId: string;
  /** "2026-10" */
  month: string;
  creatorName: string;
  handle: string;
  brand: string;
  campaign: string;
  status: 'settling' | 'locked';
  /** not locked yet, but every sale is in: AIC is checking it before it locks (the month is final or approved) */
  inReview?: boolean;
  lockAfter?: string;
  approvedOn?: string;
  lockedOn?: string;
  /** paid fields: "Nov 20", "PayPal" or "Bank transfer", the payout batch reference */
  paidOn?: string;
  payoutMethod?: 'PayPal' | 'Bank transfer';
  payoutRef?: string;
  /** when the next payout is expected, on the oldest unpaid statement: "Dec 20" */
  expectedPayout?: string;
  /** how the sales base splits by status: final sales through finalThrough, the rest still settling */
  basis?: { period: string; finalThrough?: string; finalSales: number; settlingSales: number; notes: string[] };
  /** placement null: sales on links Amazon still hides (under 10 clicks) */
  lines: { placement: PlacementKind | null; rate: number; base: number; amount: number }[];
  retainer?: number;
  adjustments: { label: string; amount: number }[];
  total: number;
}

/** A campaign's detail head: dates, product, and its sales in the three views. */
export interface CampaignDetail {
  id: string;
  name: string;
  creators: number;
  endsOn: string;
  /** set while the campaign is younger than the 14-day window: the days that are final so far */
  startedOn?: string;
  finalSoFar?: string[];
  product: { src: string; alt: string; line: string };
  sales: { final: number; settling: number; projected: number };
  /** tracking links in the campaign, 20 a page */
  links: number;
  /** the shared start of every link in the campaign, when the table shows only each link's suffix */
  linkBase?: string;
}

/** A brand with what its screens count and say about it. */
export interface BrandSummary extends Brand {
  /** "seller" or "vendor" on Amazon */
  accountType: string;
  marketplaceLabel: string;
  lastSyncAgo: string;
  creatorCount: number;
  linkCount: number;
}

/** An API key as its row shows it: its name and prefix (the full key is shown once, when it's created). */
export interface ApiKey {
  id: string;
  brandId: string;
  name: string;
  /** "aic_live_3kF9" */
  prefix: string;
  createdOn: string;
  /** "2 days ago", "today"; missing when the key has not been used */
  lastUsed?: string;
}

/** The weekly email: the latest full week whose 14-day windows have all closed, then what came in since. */
export interface WeeklyReportData {
  brand: string;
  week: { from: string; to: string };
  final: number;
  /** final since the week ended, and the days it covers */
  sinceFinal: number;
  sinceDays: string[];
  settling: number;
  settlingDays: { from: string; to: string };
  places: { placement: PlacementKind | null; clicks: number; sales: number }[];
  top: { name: string; sales: number };
}

/** The monthly email: the month's final sales, what is still settling, placements and the top three creators. */
export interface MonthlyReportData {
  brand: string;
  month: string;
  final: number;
  settling: number;
  settlingFrom: string;
  /** every day of the month is final (a month can have nothing settling yet and still be open) */
  allFinal: boolean;
  places: { placement: PlacementKind | null; clicks: number; sales: number; settling: number }[];
  top: { name: string; sales: number }[];
}

/** An invite for a brand user to set up the brand on AIC. */
export interface BrandInvite {
  brandId: string;
  brand: string;
  name: string;
  email: string;
  /** what Amazon Ads offers once connected */
  profiles: string[];
  marketplaces: string[];
}

/** The Invite creators dialog: the campaign, creators to pick from (some pre-picked) and the default rates. With
    the database: the campaign's id, every open campaign to choose from, and each creator's id. */
export interface InviteDraft {
  campaignId?: string;
  campaign: string;
  endsOn: string;
  rates: Record<PlacementKind, number>;
  campaigns?: { id: string; name: string; brand: string; endsOn: string; rates: Record<PlacementKind, number> }[];
  candidates: { id?: string; name: string; handle: string; photo?: string; campaigns: string[]; picked: boolean }[];
}

/** The admin overview: November's creator earnings across brands, the strip, sync health and what needs action. */
export interface AdminOverviewData {
  month: string;
  earnings: number;
  settling: number;
  lockAfter: string;
  /** creator earnings reported so far on each of the 14 settling days, oldest first */
  windowValues: number[];
  sales: number;
  salesSettling: number;
  clicks: number;
  creatorsActive: number;
  creatorsAll: number;
  /** the brand whose sync failed most recently, or null when none has */
  failed: { brand: string; brandId: string; failedAt: string; lastGood: string } | null;
  synced: { brand: string; ago: string }[];
  syncedMore: number;
  action: {
    applications: number;
    toLock: number;
    toLockMonth: string;
    /** "2026-11", for the Statements page */
    toLockKey: string;
    notConnected: number;
    failedSyncs: number;
  };
}

export type StatementStatus = 'Settling' | 'Final' | 'Approved' | 'Locked' | 'Paid';

/** The months statements exist for, newest first, with counts by status where the screen filters them. */
export interface StatementMonths {
  months: {
    month: string;
    counts?: Record<StatementStatus, number>;
    settling: boolean;
    /** approved statements may lock now; otherwise from the day after lockAfter ("Dec 28") */
    lockReady?: boolean;
    lockAfter?: string;
  }[];
  /** the month the screen opens on */
  current: string;
  lockAfter: string;
}

/** One creator's commission rule as the rules screen edits it (rates are percents of final sales). */
export interface CommissionRuleView {
  creator: string;
  /** what it is for: "Winter glow, Haverly Skin", or the brand alone for every campaign of it */
  scope?: string;
  rates: { mc: number; mcg: number; lib: number; fb: number };
  retainer: number;
}

/** Platform settings the admin edits: Discord alerts, white-label, subscription hooks. */
export interface PlatformSettings {
  discord: { webhookUrl: string; onApplication: boolean; onStep: boolean; onSyncFail: boolean };
  whiteLabel: { productName: string; shortName: string; logoFile: string; main: string; accent: string };
  subscriptions: { endpointUrl: string };
}

/** What the two Discord messages look like, from a recent application and onboarding step. */
export interface DiscordPreview {
  application: { name: string; handle: string; accounts: string[]; placements: string[] };
  step: { creator: string; campaign: string; brand: string; placements: string[] };
}

/** Home: one example sale followed from link to statement, and the platform totals in the counter strip. */
export interface HomeShowcase {
  sale: {
    product: string;
    photo: string;
    units: number;
    placement: PlacementKind;
    amount: number;
    clickedOn: string;
    day: number;
  };
  platform: { creators: number; clicks: number; sales: number; statementsLocked: number; syncedAgo: string };
}

/* ==== Chrome: what the sidebars, top bars and panels show (lib/data/chrome.ts) ==== */

/** A notification as its panel row shows it: a bold line and a sentence. */
export interface ChromeNote {
  title: string;
  body: string;
  href: string;
  unread: boolean;
}
/** The signed-in person in the account panel. */
export interface ChromeUser {
  name: string;
  sub: string;
  initials?: string;
  photo?: string;
}
/** A group of suggested results shown before anything is typed in search. */
export interface SuggestGroup {
  label: string;
  items: SearchItem[];
}

export interface AdminChromeData {
  me: ChromeUser;
  brands: { name: string; href: string }[];
  /** every campaign, for the switcher's jump list */
  campaigns: { name: string; brand: string; status: string; href: string }[];
  counts: {
    brands: number;
    creators: number;
    applications: number;
    requests?: number;
    campaigns: number;
    links: number;
  };
  failedSyncs: number;
  syncedAgo: string;
  suggest: SuggestGroup[];
  notes: ChromeNote[];
}

export interface BrandChromeData {
  brand: { name: string; initials: string };
  counts: { campaigns: number; creators: number; links: number };
  campaigns: { id: string; name: string; creators: number; endsOn: string }[];
  syncedAgo: string;
  suggest: SuggestGroup[];
  notes: ChromeNote[];
  me: ChromeUser;
  /** the 30 days the date range offers, and where settling starts */
  days: string[];
  finalDays: number;
}

export interface CreatorChromeData {
  me: ChromeUser & { initials: string; photo: string };
  linkCount: number;
  campaigns: { name: string; sub: string; href: string }[];
  syncedAgo: string;
  notes: ChromeNote[];
}

/* ==== Creator journey: campaigns, Home KPIs and payout, connections, invite links ==== */

/** A creator's Instagram or Facebook account as AIC reads it through the platform's own login. */
export interface SocialConnection {
  platform: 'Instagram' | 'Facebook';
  /** 'expired': the login lapsed, so followers and posts stop updating until the creator reconnects */
  status: 'connected' | 'expired' | 'not-connected';
  handle?: string;
  /** the follower count as last read, a number so the screens format it */
  followers?: number;
  /** "12 min ago", "Nov 28" */
  syncedAgo?: string;
  /** Facebook: the Page the creator connected */
  page?: string;
}

/** What a campaign asks of creators: product, dates, brief, rules, deliverables and files. */
export interface CampaignBrief {
  /** the campaign's database id (answering an invite from the campaign page) */
  campaignId?: string;
  id: string;
  name: string;
  brand: string;
  startsOn: string;
  endsOn: string;
  product: { src: string; alt: string; name: string };
  brief: string;
  dos: string[];
  donts: string[];
  deliverables: string[];
  assets: { name: string; kind: string; size: string; href: string }[];
  rates: Record<PlacementKind, number>;
  retainer?: number;
}

/** One campaign as the creator sees it: the brief, their links and how it is doing for them. */
export interface CreatorCampaign extends CampaignBrief {
  status: 'live' | 'invited' | 'ended';
  links: { placement: PlacementKind; clicks: number; rate: number; url: string }[];
  /** null before the campaign starts for this creator */
  perf: {
    period: string;
    clicks: number;
    orders: number;
    ordersSettling: number;
    sales: number;
    salesSettling: number;
    commission: number;
    commissionSettling: number;
  } | null;
}

/** The creator Home KPI row: one period, final plus settling in each figure. */
export interface CreatorKpis {
  period: string;
  range: string;
  clicks: number;
  orders: number;
  ordersSettling: number;
  sales: number;
  salesSettling: number;
  commission: number;
  commissionSettling: number;
  /** their links are being used, but Amazon shows no figures yet: it starts at 10 clicks */
  waiting: boolean;
}

/** The next payout the creator can expect, from their statements. */
export interface NextPayout {
  amount: number;
  /** "Dec 19" */
  expectedOn: string;
  method: string;
  /** the statement it pays */
  statementId: string;
  month: string;
  status: 'settling' | 'locked' | 'scheduled' | 'paid';
  /** one line on what happens before it is paid */
  note: string;
}

/** A reusable link that lets creators join a campaign on set terms, until it is used up, expires or is revoked. */
export interface InviteLink {
  id: string;
  url: string;
  used: number;
  cap: number;
  expiresOn: string;
  template: string;
  rates: Record<PlacementKind, number>;
  retainer?: number;
  revoked?: boolean;
}

/* ---- Creator > Accounts: the logins a creator signs in with, the accounts each login
   lets AIC read, and what happened to them ---- */
export interface CreatorLogin {
  id: string;
  /** Instagram adds the one account signed in with; Facebook adds every Page managed and the Instagram accounts linked to them */
  platform: 'Instagram' | 'Facebook';
  /** the name on the login: "@imanimakes", "Imani Brooks" */
  name: string;
  status: 'connected' | 'expired';
  since: string;
  /** "12 min ago"; for an expired login, the day it lapsed */
  read: string;
}

export interface TrackedAccount {
  id: string;
  platform: 'Instagram' | 'Facebook';
  /** "@imanimakes" or the Page's name */
  name: string;
  kind: 'Instagram account' | 'Facebook Page';
  loginId: string;
  followers: number;
  /** gained in the last 30 days */
  views30: number;
  videos30: number;
  /** false while its login is expired: figures stop updating */
  live: boolean;
}

export interface AccountEvent {
  date: string;
  text: string;
  tone: 'good' | 'warn' | 'neutral';
}

export interface CreatorAccounts {
  logins: CreatorLogin[];
  accounts: TrackedAccount[];
  activity: AccountEvent[];
  /** the sign-ins offered in Connect an account (empty until AIC's Meta app is set up) */
  ways?: ('Instagram' | 'Facebook')[];
}
