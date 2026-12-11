import { PilotWalkCard } from './PilotWalkCard'
import { getGuideBySlug, getGuideSlugById } from '@/lib/guides/queries'
import { approvedJourneysOrigin } from '@/lib/guides/adoption'
import { optionalQuery } from '@/lib/resilience/optional'
import { getApprovedWalkPublication, getArticleWalk } from '@/lib/walks/publication'
import { districtHref, readDistrictDay } from '../../../../journeys/lib/walks/district-day'
import { readPilotWalk } from '../../../../journeys/lib/walks/published-walk'
import type { Locale } from '@/lib/i18n/config'

import { articlePlan, enabledPilotPlan } from '../../../../journeys/lib/walks/plans'

export function SavedPilotWalk({ locale }: { locale: Locale }) {
  const plan = enabledPilotPlan(locale)
  return plan && <PilotWalkCard key={plan.id} plan={plan} savedOnly />
}

async function dayLink(market: string, slug: string, approval?: string) {
  if (!approval) return null
  const day = await optionalQuery('article-district-day', () => readDistrictDay(market, process.env), null)
  return day && [day.first, day.second].some(w => w.article === slug && w.publicationId === approval)
    ? { path: districtHref(day), title: day.title } : null
}

export async function readArticlePilotPlan({ locale, authoredLocale, category, slug }: {
  locale: Locale
  authoredLocale: Locale
  category: string
  slug: string
}) {
  if (category !== 'destinations' || locale !== authoredLocale) return null

  const plan = articlePlan(slug, locale)
  if (!plan) return authoredArticlePilotPlan({ locale, slug })
  // Link the guide Operations currently approved for this walk. Only before any approval
  // exists does the reviewed pilot's configured guide remain the fallback.
  const publication = await optionalQuery('article-pilot-publication', () => getApprovedWalkPublication(plan.id), null)
  const published = publication && publication.walkId === plan.id &&
    publication.destinationSlug === plan.destinationSlug && publication.locale === plan.locale
  const approvedSlug = published
    ? await optionalQuery('article-pilot-publication-guide', () => getGuideSlugById(publication.guideId), null)
    : null
  const configured = process.env[plan.guideEnv]?.trim() ?? ''
  const guideSlug = approvedSlug ?? (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(configured) ? configured : null)
  // Publication is checked by the existing public guide reader. The free route is usable during read failures.
  const guide = guideSlug
    ? await optionalQuery('article-pilot-guide', () => getGuideBySlug(guideSlug), null)
    : null
  const guideHref = guide && guide.source === 'db' && guide.slug === guideSlug
    ? `/${locale}/g/${guide.slug}`
    : null
  if (published && publication.id) {
    const current = await optionalQuery('article-pilot-reviewed-route', () => readPilotWalk(plan, process.env), null)
    if (current?.state === 'ready' && current.walk.publicationId === publication.id) {
      return { plan: current.walk, guideHref, source: 'approved' as const, day: await dayLink(plan.destinationSlug, slug, publication.id) }
    }
  }
  return { plan, guideHref, source: approvedSlug ? 'approved' as const : 'reviewed' as const }
}

/**
 * An article with no reviewed registry route may name an Operations-approved creator walk.
 * The walk is composed through the same approved-publication reader travellers use.
 */
async function authoredArticlePilotPlan({ locale, slug }: { locale: Locale; slug: string }) {
  const routed = await optionalQuery('article-pilot-authored-link', () => getArticleWalk(slug), null)
  if (!routed || routed.locale !== locale) return null
  const walk = await optionalQuery('article-pilot-authored-route',
    () => readPilotWalk({ id: routed.walkId, locale: routed.locale, destinationSlug: routed.destinationSlug, stops: [] }, process.env), null)
  if (!walk || walk.state !== 'ready') return null
  const approvedSlug = await optionalQuery('article-pilot-authored-guide', () => getGuideSlugById(routed.guideId), null)
  const guide = approvedSlug ? await optionalQuery('article-pilot-authored-guide-read', () => getGuideBySlug(approvedSlug), null) : null
  const guideHref = guide && guide.source === 'db' && guide.slug === approvedSlug ? `/${locale}/g/${guide.slug}` : null
  return { plan: walk.walk, guideHref, source: 'approved' as const, day: await dayLink(routed.destinationSlug, slug, walk.walk.publicationId) }
}

export function ArticlePilotPlan({ data }: {data: NonNullable<Awaited<ReturnType<typeof readArticlePilotPlan>>>}) {
  const { plan, guideHref } = data
  const origin = approvedJourneysOrigin()
  const walkHref = origin && `${origin}/${plan.locale === 'zh-hk' ? 'zh-HK' : plan.locale}/walks/${encodeURIComponent(plan.id)}`
  return <><PilotWalkCard key={plan.id} plan={plan} guideHref={guideHref} walkHref={walkHref} />
    {origin && 'day' in data && data.day && <p><a href={origin + data.day.path}>查看整日行程：{data.day.title}</a></p>}</>
}
