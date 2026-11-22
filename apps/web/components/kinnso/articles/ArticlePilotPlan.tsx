import { PilotWalkCard } from './PilotWalkCard'
import { getGuideBySlug } from '@/lib/guides/queries'
import { optionalQuery } from '@/lib/resilience/optional'
import type { Locale } from '@/lib/i18n/config'

import { enabledPilotPlan } from '../../../../journeys/lib/walks/plans'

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
