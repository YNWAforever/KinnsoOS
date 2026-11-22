import { PilotWalkCard } from './PilotWalkCard'
import { getGuideBySlug } from '@/lib/guides/queries'
import { optionalQuery } from '@/lib/resilience/optional'
import type { Locale } from '@/lib/i18n/config'

const plans = {
  HK: {
    locale: 'zh-hk',
    slug: 'kj-tips-must-go-hong-kong-west-kowloon-cultural-district',
    guideEnv: 'KINNSO_ARTICLE_PILOT_HK_GUIDE',
    id: 'west-kowloon-waterfront',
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
  TW: {
    locale: 'zh-tw',
    slug: 'tips-travel-taiwan-taipei-101-info',
    guideEnv: 'KINNSO_ARTICLE_PILOT_TW_GUIDE',
    id: 'xinyi-taipei-101',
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
} as const

type Market = keyof typeof plans

function enabledPilotPlan(locale: Locale) {
  const markets = (process.env.KINNSO_ARTICLE_PILOT_MARKETS ?? '').split(',').map(value => value.trim())
  const market = (Object.keys(plans) as Market[]).find(key => plans[key].locale === locale && markets.includes(key))
  return market ? plans[market] : null
}

export function SavedPilotWalk({ locale }: { locale: Locale }) {
  const plan = enabledPilotPlan(locale)
  return plan && <PilotWalkCard key={plan.id} plan={plan} savedOnly />
}

export async function readArticlePilotPlan({ locale, authoredLocale, category, slug }: {
  locale: Locale
  authoredLocale: Locale
  category: string
  slug: string
}) {
  if (category !== 'destinations' || locale !== authoredLocale) return null

  const plan = enabledPilotPlan(locale)
  if (!plan || plan.slug !== slug) return null
  const guideSlug = process.env[plan.guideEnv]?.trim()
  // Publication is checked by the existing public guide reader. The free route is usable during read failures.
  const guide = guideSlug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(guideSlug)
    ? await optionalQuery('article-pilot-guide', () => getGuideBySlug(guideSlug), null)
    : null
  const guideHref = guide && guide.source === 'db' && guide.slug === guideSlug
    ? `/${locale}/g/${guide.slug}`
    : null
  return { plan, guideHref }
}

export function ArticlePilotPlan({ data }: {data: NonNullable<Awaited<ReturnType<typeof readArticlePilotPlan>>>}) {
  const { plan, guideHref } = data
  return <PilotWalkCard key={plan.id} plan={plan} guideHref={guideHref} />
}
