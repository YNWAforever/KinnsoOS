import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { ArticlePilotPlan, readArticlePilotPlan } from '@/components/kinnso/articles/ArticlePilotPlan'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Kinnso 市場試行預覽',
  robots: { index: false, follow: false },
}

const slugs = {
  'zh-hk': 'kj-tips-must-go-hong-kong-west-kowloon-cultural-district',
  'zh-tw': 'tips-travel-taiwan-taipei-101-info',
}

export default async function PilotReview({ params }: { params: Promise<{ locale: string }> }) {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.KINNSO_SYNTHETIC_RUN !== 'true') notFound()
  const { locale } = await params
  if (locale !== 'zh-hk' && locale !== 'zh-tw') notFound()

  const slug = slugs[locale]
  const data = await readArticlePilotPlan({ locale, authoredLocale: locale, category: 'destinations', slug })
  if (!data) notFound()

  return (
    <article className="k2-container max-w-3xl py-10">
      <h1 className="k2-display mb-3 text-3xl font-semibold text-kinnso-ink">
        {locale === 'zh-hk' ? '西九龍試行預覽' : '台北試行預覽'}
      </h1>
      <p className="mb-7 text-kinnso-muted">審閱步行路線及參觀資訊。收藏及行程套用已在獨立測試環境演練。</p>
      <ArticlePilotPlan data={data} />
      <p className="flex flex-wrap gap-x-6 gap-y-3 text-sm font-semibold text-kinnso-ink">
        <a className="underline underline-offset-4" href={`https://www.kinnso.ai/${locale}/articles/destinations/${slug}`}>閱讀 Kinnso 原文</a>
        <a className="underline underline-offset-4" href={`/${locale === 'zh-hk' ? 'zh-tw' : 'zh-hk'}/pilot-review`}>
          {locale === 'zh-hk' ? '查看台北預覽' : '查看西九龍預覽'}
        </a>
      </p>
    </article>
  )
}
