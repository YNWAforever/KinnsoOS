export type Market = 'HK' | 'TW' | 'SG';
export type PlanLocale = 'zh-hk' | 'zh-tw';

const marketLabels: Record<Market, string> = {HK: '香港', TW: '台北', SG: '新加坡'};
export function marketLabel(market: Market) {
  return marketLabels[market];
}

export type PilotPlan = {
  market: Market;
  locale: PlanLocale;
  slug: string;
  guideEnv: string;
  id: string;
  destinationSlug: string;
  destinationName: string;
  title: string;
  stops: readonly { id: string; name: string; detail: string }[];
  tip: string;
  visitorInfo: string;
  visitorLabel: string;
  /** Demo routes stay disabled unless the deployment explicitly enables the network demo. */
  demo?: boolean;
};

const plans: readonly PilotPlan[] = [
  {
    market: 'HK',
    locale: 'zh-hk',
    slug: 'kj-tips-must-go-hong-kong-west-kowloon-cultural-district',
    guideEnv: 'KINNSO_ARTICLE_PILOT_HK_GUIDE',
    id: 'west-kowloon-waterfront',
    destinationSlug: 'west-kowloon',
    destinationName: '西九文化區',
    title: '西九海濱散步路線',
    stops: [
      { id: 'm-plus', name: 'M+ 博物館', detail: '從 M+ 外圍出發，沿公共通道欣賞博物館建築。' },
      { id: 'art-park', name: '藝術公園', detail: '走到藝術公園，在草地旁稍作休息。' },
      { id: 'palace-museum', name: '香港故宮文化博物館', detail: '沿海濱長廊步行至香港故宮文化博物館一帶，欣賞維港景色。' },
    ],
    tip: '想入館的話，出發前先查閱開放時間及門票安排。',
    visitorInfo: 'https://www.mplus.org.hk/tc/plan-your-visit/',
    visitorLabel: '查看 M+ 參觀資訊',
  },
  {
    market: 'HK',
    locale: 'zh-hk',
    slug: 'demo-west-kowloon-sculpture',
    guideEnv: 'KINNSO_ARTICLE_PILOT_HK_SCULPTURE_GUIDE',
    id: 'west-kowloon-sculpture-walk',
    destinationSlug: 'west-kowloon',
    destinationName: '西九文化區',
    title: '西九海濱雕塑散步路線',
    stops: [
      { id: 'art-park-north', name: '藝術公園北岸', detail: '由藝術公園北岸入口出發，沿草地旁的步道前行。' },
      { id: 'sculpture-garden', name: '雕塑花園', detail: '在雕塑花園一帶放慢腳步，沿途觀察戶外作品。' },
      { id: 'harbour-front', name: '海濱長廊', detail: '走到海濱長廊，沿欄杆旁的指示往碼頭方向走。' },
    ],
    tip: '此為合成示範路線，未經真實現場核對。',
    visitorInfo: 'https://www.mplus.org.hk/tc/',
    visitorLabel: '查看西九參觀資訊',
    demo: true,
  },
  {
    market: 'HK',
    locale: 'zh-hk',
    slug: 'demo-central-mid-levels',
    guideEnv: 'KINNSO_ARTICLE_PILOT_HK_CENTRAL_GUIDE',
    id: 'central-mid-levels-demo',
    destinationSlug: 'central-mid-levels',
    destinationName: '中環至半山（合成示範）',
    title: '中環街市半山散步路線',
    stops: [
      { id: 'central-market', name: '中環街市', detail: '由中環街市出發，沿行人天橋往半山方向走。' },
      { id: 'mid-levels-escalator', name: '中環至半山自動扶梯', detail: '沿自動扶梯旁的步道往上，留意行人指示。' },
      { id: 'tai-kwun', name: '大館', detail: '抵達大館一帶，在建築群外圍觀察歷史建築。' },
    ],
    tip: '此為合成示範路線，未經真實現場核對。',
    visitorInfo: 'https://www.centralmarket.hk/',
    visitorLabel: '查看中環街市資訊',
    demo: true,
  },
  {
    market: 'TW',
    locale: 'zh-tw',
    slug: 'tips-travel-taiwan-taipei-101-info',    guideEnv: 'KINNSO_ARTICLE_PILOT_TW_GUIDE',
    id: 'xinyi-taipei-101',
    destinationSlug: 'xinyi',
    destinationName: '台北信義區',
    title: '從捷運走到台北 101',
    stops: [
      { id: 'city-hall-station', name: '捷運市政府站', detail: '從捷運市政府站出發，依站內指標往信義商圈。' },
      { id: 'xinyi', name: '信義商圈', detail: '沿信義商圈的行人步道，往台北 101 方向走。' },
      { id: 'taipei-101', name: '台北 101', detail: '抵達台北 101，在大樓外欣賞建築，有興趣再安排登上觀景台。' },
    ],
    tip: '打算登上觀景台時，先查閱當日開放時間和入場資訊。',
    visitorInfo: 'https://www.taipei-101.com.tw/tw/observatory',
    visitorLabel: '查看台北 101 觀景台資訊',
  },
  {
    market: 'TW',
    locale: 'zh-tw',
    slug: 'demo-xinyi-city-hall',
    guideEnv: 'KINNSO_ARTICLE_PILOT_TW_CITY_HALL_GUIDE',
    id: 'xinyi-city-hall-walk',
    destinationSlug: 'xinyi',
    destinationName: '台北信義區',
    title: '信義親子散步路線',
    stops: [
      { id: 'city-hall-square', name: '市府廣場', detail: '由捷運市政府站出口走到市府廣場，沿廣場邊緣前行。' },
      { id: 'song-gao-road', name: '松高路', detail: '沿松高路的行人道步行，留意路口指示。' },
      { id: 'xinyi-public-space', name: '信義廣場', detail: '在信義廣場一帶停留休息，再按需要安排下一站。' },
    ],
    tip: '此為合成示範路線，未經真實現場核對。',
    visitorInfo: 'https://www.travel.taipei/',
    visitorLabel: '查看台北旅遊資訊',
    demo: true,
  },
  {
    market: 'TW',
    locale: 'zh-tw',
    slug: 'demo-dadaocheng',
    guideEnv: 'KINNSO_ARTICLE_PILOT_TW_DADAOCHENG_GUIDE',
    id: 'dadaocheng-demo',
    destinationSlug: 'dadaocheng',
    destinationName: '大稻埕（合成示範）',
    title: '大稻埕老街散步路線',
    stops: [
      { id: 'north-gate', name: '北門', detail: '從北門出發，沿指標往大稻埕方向走。' },
      { id: 'dihua-street', name: '迪化街', detail: '沿迪化街騎樓步行，留意行人與店家動線。' },
      { id: 'dadaocheng-wharf', name: '大稻埕碼頭', detail: '抵達大稻埕碼頭一帶，在河岸旁觀察來往船隻。' },
    ],
    tip: '此為合成示範路線，未經真實現場核對。',
    visitorInfo: 'https://www.travel.taipei/',
    visitorLabel: '查看台北旅遊資訊',
    demo: true,
  },
  {
    market: 'SG',
    locale: 'zh-hk',
    slug: 'demo-marina-bay',
    guideEnv: 'KINNSO_ARTICLE_PILOT_SG_GUIDE',
    id: 'marina-bay-demo',
    destinationSlug: 'marina-bay',
    destinationName: '濱海灣（合成示範）',
    title: '濱海灣散步路線',
    stops: [
      { id: 'marina-bay-sands', name: '濱海灣金沙', detail: '由濱海灣金沙外圍出發，沿水岸步道往花園方向走。' },
      { id: 'art-science-museum', name: '藝術科學博物館', detail: '經過藝術科學博物館一帶，在對岸欣賞建築外觀。' },
      { id: 'gardens-by-the-bay', name: '濱海灣花園', detail: '抵達濱海灣花園外圍，沿指示牌觀察園區入口。' },
    ],
    tip: '此為合成示範路線，未經真實現場核對。',
    visitorInfo: 'https://www.gardensbythebay.com.sg/',
    visitorLabel: '查看濱海灣花園資訊',
    demo: true,
  },
];

export type WalkStop = { walkStopId?:string; id: string; name: string; reviewedId?: string; legacyId?: string };
/**
 * A public walk identity. Reviewed registry routes carry their seeded stops and tip; creator
 * authored walks carry only the identity the publication names, with stops from the guide.
 */
export type WalkTarget = {
  id: string;
  locale: PlanLocale;
  stops?: readonly { id: string; name: string }[];
  guideEnv?: string;
  destinationSlug?: string;
  destinationName?: string;
  market?: Market;
};
export function walkStopKeys(stop: WalkStop): string[] {
  return [...new Set([stop.id, stop.legacyId, stop.reviewedId].filter((id): id is string => !!id))];
}

export type ShopNote = { branchName: string; note: string; expiresAt: string };
export type Walk = {
  id: string;
  locale: PlanLocale;
  title: string;
  stops: readonly (WalkStop & { detail: string; shopNote?: ShopNote })[];
  tip?: string;
  fieldDirections?: import('./field-directions').FieldDirections;
  visitorInfo?: string;
  visitorLabel?: string;
  credit?: { guideId: string; name: string; version: number };
  /** The Operations approval this page served; measurement keeps it across later revisions. */
  publicationId?: string;
};

function enabledMarkets() {
  return (process.env.KINNSO_ARTICLE_PILOT_MARKETS ?? '').split(',').map(value => value.trim()).filter(Boolean);
}

/** Demo routes are opt-in so the pilot preview keeps its two reviewed routes unless asked. */
export function planEnabled(plan: PilotPlan) {
  if (!plan.demo) return enabledMarkets().includes(plan.market);
  return enabledMarkets().includes(plan.market) && process.env.KINNSO_WALK_NETWORK_DEMO === 'true';
}

export function enabledPilotPlans(): PilotPlan[] {
  return plans.filter(planEnabled);
}

/** First enabled plan for a locale; prefer destinationPlan when a surface names a destination. */
export function enabledPilotPlan(locale: string): PilotPlan | null {
  return enabledPilotPlans().find(plan => plan.locale === locale) ?? null;
}

/**
 * The enabled route authored for one article. A language can carry several enabled routes,
 * so the article slug must select among them; taking the first enabled plan for the locale
 * makes every other article in that language unresolvable.
 */
export function articlePlan(articleSlug: string, locale: string): PilotPlan | null {
  return enabledPilotPlans().find(plan => plan.slug === articleSlug && plan.locale === locale) ?? null;
}

/** Every enabled route for one destination, in registry order. */
export function destinationPlans(destinationSlug: string, locale: string): PilotPlan[] {
  return enabledPilotPlans().filter(plan => plan.destinationSlug === destinationSlug && plan.locale === locale);
}

/** The first enabled plan that composes a destination's own route. */
export function destinationPlan(destinationSlug: string, locale: string): PilotPlan | null {
  return destinationPlans(destinationSlug, locale)[0] ?? null;
}

/** Reviewed route by walk id, independent of which markets the current deployment enables. */
export function reviewedPlan(walkId: string): PilotPlan | null {
  return plans.find(plan => plan.id === walkId) ?? null;
}

export function reviewedPlans(): PilotPlan[] {
  return [...plans];
}

export type { PilotPlan as Plan };
