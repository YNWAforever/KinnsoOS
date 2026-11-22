import Link from 'next/link'
import { getGuideBySlug } from '@/lib/guides/queries'
import { optionalQuery } from '@/lib/resilience/optional'
import type { Locale } from '@/lib/i18n/config'

const plans = {
  HK: {
    locale: 'zh-hk',
    slug: 'kj-tips-must-go-hong-kong-west-kowloon-cultural-district',
    guideEnv: 'KINNSO_ARTICLE_PILOT_HK_GUIDE',
    title: '西九海濱散步路線',
    stops: [
      '從 M+ 外圍出發，沿公共通道欣賞博物館建築。',
      '走到藝術公園，在草地旁稍作休息。',
      '沿海濱長廊步行至香港故宮文化博物館一帶，欣賞維港景色。',
    ],
    tip: '想入館的話，出發前先查閱開放時間及門票安排。',
    visitorInfo: 'https://www.mplus.org.hk/tc/plan-your-visit/',
    visitorLabel: '查看 M+ 參觀資訊',
  },
  TW: {
    locale: 'zh-tw',
    slug: 'tips-travel-taiwan-taipei-101-info',
    guideEnv: 'KINNSO_ARTICLE_PILOT_TW_GUIDE',
    title: '從捷運走到台北 101',
    stops: [
      '從捷運市政府站出發，依站內指標往信義商圈。',
      '沿信義商圈的行人步道，往台北 101 方向走。',
      '抵達台北 101，在大樓外欣賞建築，有興趣再安排登上觀景台。',
    ],
    tip: '打算登上觀景台時，先查閱當日開放時間和入場資訊。',
    visitorInfo: 'https://www.taipei-101.com.tw/tw/observatory',
    visitorLabel: '查看台北 101 觀景台資訊',
  },
} as const

type Market = keyof typeof plans

export async function readArticlePilotPlan({ locale, authoredLocale, category, slug }: {
  locale: Locale
  authoredLocale: Locale
  category: string
  slug: string
}) {
  if (category !== 'destinations' || locale !== authoredLocale) return null

  const market = (Object.keys(plans) as Market[]).find(key => {
    const plan = plans[key]
    return plan.locale === locale && plan.slug === slug
  })
  const enabledMarkets = (process.env.KINNSO_ARTICLE_PILOT_MARKETS ?? '').split(',').map(value => value.trim())
  if (!market || !enabledMarkets.includes(market)) return null

  const plan = plans[market]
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
  return (
    <aside aria-labelledby="article-pilot-plan" className="k2-card mb-8 p-5 sm:p-6">
      <h2 id="article-pilot-plan" className="k2-display text-2xl font-semibold text-kinnso-ink">{plan.title}</h2>
      <ol className="mt-4 list-decimal space-y-2 pl-5 text-kinnso-ink">
        {plan.stops.map(stop => <li key={stop}>{stop}</li>)}
      </ol>
      <p className="mt-4 text-sm text-kinnso-muted">{plan.tip}</p>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
        {guideHref && <Link href={guideHref} className="k2-btn-ghost">查看及收藏路線</Link>}
        <a href={plan.visitorInfo} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-kinnso-ink underline underline-offset-4">{plan.visitorLabel}</a>
      </div>
    </aside>
  )
}
