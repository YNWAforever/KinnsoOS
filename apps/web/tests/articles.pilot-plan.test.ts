import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { guide, guideSlug, publication, articleWalk, walkReader } = vi.hoisted(() => ({
  guide: vi.fn<(slug: string) => Promise<unknown>>(),
  guideSlug: vi.fn<(id: string) => Promise<unknown>>(),
  publication: vi.fn<(walkId: string) => Promise<unknown>>(),
  articleWalk: vi.fn<(slug: string) => Promise<unknown>>(),
  walkReader: vi.fn<(target: unknown, env: unknown) => Promise<unknown>>(),
}))
vi.mock('@/lib/guides/queries', () => ({ getGuideBySlug: guide, getGuideSlugById: guideSlug }))
vi.mock('@/lib/walks/publication', () => ({ getApprovedWalkPublication: publication, getArticleWalk: articleWalk }))
vi.mock('../../journeys/lib/walks/published-walk', () => ({ readPilotWalk: walkReader }))

import { readArticlePilotPlan } from '@/components/kinnso/articles/ArticlePilotPlan'
import type { Locale } from '@/lib/i18n/config'
import { reviewedPlans } from '../../journeys/lib/walks/plans'

const allMarkets = 'HK,TW,SG'
const read = (plan: { slug: string; locale: Locale }, authoredLocale: Locale = plan.locale) =>
  readArticlePilotPlan({ locale: plan.locale, authoredLocale, category: 'destinations', slug: plan.slug })

beforeEach(() => {
  process.env.KINNSO_ARTICLE_PILOT_MARKETS = allMarkets
  process.env.KINNSO_WALK_NETWORK_DEMO = 'true'
  for (const plan of reviewedPlans()) process.env[plan.guideEnv] = `guide-${plan.id}`
  guide.mockClear().mockImplementation(async (slug) => ({ source: 'db', slug }))
  guideSlug.mockReset().mockResolvedValue(null)
  publication.mockReset().mockResolvedValue(null)
  articleWalk.mockReset().mockResolvedValue(null)
  walkReader.mockReset()
})

afterEach(() => {
  process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW'
  delete process.env.KINNSO_WALK_NETWORK_DEMO
  for (const plan of reviewedPlans()) delete process.env[plan.guideEnv]
})

describe('editorial article route resolution', () => {
  it('resolves every enabled article to its own route, including additional routes in one language', async () => {
    const plans = reviewedPlans()
    expect(plans).toHaveLength(7)
    // Three enabled routes share zh-hk and two share zh-tw. A first-plan-per-language
    // lookup reaches only one route in each language, so the rest must not be shadowed.
    const sharedLanguage = (locale: string) => plans.filter((plan) => plan.locale === locale)
    expect(sharedLanguage('zh-hk')).toHaveLength(4)
    expect(sharedLanguage('zh-tw')).toHaveLength(3)

    const resolved = await Promise.all(plans.map((plan) => read(plan)))
    expect(resolved.every(Boolean)).toBe(true)
    expect(resolved.map((data) => data?.plan.id)).toEqual(plans.map((plan) => plan.id))
    expect(new Set(resolved.map((data) => data?.plan.id)).size).toBe(plans.length)
    expect(resolved.map((data) => data?.guideHref))
      .toEqual(plans.map((plan) => `/${plan.locale}/g/guide-${plan.id}`))
  })

  it('keeps each route off unless its own market and the demo flag enable it', async () => {
    process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW'
    delete process.env.KINNSO_WALK_NETWORK_DEMO
    const bySlug = (slug: string) => reviewedPlans().find((plan) => plan.slug === slug)!
    const westKowloon = bySlug('kj-tips-must-go-hong-kong-west-kowloon-cultural-district')
    const central = bySlug('demo-central-mid-levels')
    const taipei = bySlug('tips-travel-taiwan-taipei-101-info')
    const dadaocheng = bySlug('demo-dadaocheng')
    const marinaBay = bySlug('demo-marina-bay')

    expect((await read(westKowloon!))?.plan.id).toBe(westKowloon!.id)
    expect((await read(taipei!))?.plan.id).toBe(taipei!.id)
    for (const demo of [central!, dadaocheng!, marinaBay!]) expect(await read(demo)).toBeNull()

    process.env.KINNSO_WALK_NETWORK_DEMO = 'true'
    expect((await read(central!))?.plan.id).toBe(central!.id)
    expect((await read(dadaocheng!))?.plan.id).toBe(dadaocheng!.id)
    // SG shares zh-hk with the Hong Kong routes and is still gated on its own market.
    expect(await read(marinaBay!)).toBeNull()

    process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW,SG'
    expect((await read(marinaBay!))?.plan.id).toBe(marinaBay!.id)
  })

  it('never lends a route to another language, a fallback translation or a non-destination article', async () => {
    const bySlug = (slug: string) => reviewedPlans().find((plan) => plan.slug === slug)!
    const westKowloon = bySlug('kj-tips-must-go-hong-kong-west-kowloon-cultural-district')
    const taipei = bySlug('tips-travel-taiwan-taipei-101-info')
    expect(await read({ slug: westKowloon!.slug, locale: 'zh-tw' })).toBeNull()
    expect(await read({ slug: taipei!.slug, locale: 'zh-hk' })).toBeNull()
    expect(await read(westKowloon!, 'zh-tw')).toBeNull()
    expect(await readArticlePilotPlan({
      locale: 'zh-hk', authoredLocale: 'zh-hk', category: 'dining', slug: westKowloon!.slug,
    })).toBeNull()
    expect(await read({ slug: 'not-a-walk-article', locale: 'zh-hk' })).toBeNull()
  })

  it('keeps the saved-route card without a guide link when the guide is missing or unpublished', async () => {
    const [westKowloon] = reviewedPlans()
    delete process.env[westKowloon!.guideEnv]
    expect(await read(westKowloon!)).toEqual({ plan: westKowloon, guideHref: null, source: 'reviewed' })

    process.env[westKowloon!.guideEnv] = 'Not A Guide Slug'
    expect((await read(westKowloon!))?.guideHref).toBeNull()

    guide.mockResolvedValueOnce(null)
    process.env[westKowloon!.guideEnv] = 'published-west-kowloon'
    expect((await read(westKowloon!))?.guideHref).toBeNull()

    guide.mockResolvedValueOnce({ source: 'db', slug: 'a-different-guide' })
    expect((await read(westKowloon!))?.guideHref).toBeNull()

    guide.mockRejectedValueOnce(new Error('guide read failed'))
    process.env[westKowloon!.guideEnv] = 'published-west-kowloon'
    // The free route stays usable during a guide read failure, without a link.
    expect(await read(westKowloon!)).toEqual({ plan: westKowloon, guideHref: null, source: 'reviewed' })
  })
})

describe('editorial guide link follows the current publication', () => {
  const approved = (plan: { id: string; destinationSlug: string; locale: string }, guideId: string) =>
    ({ walkId: plan.id, destinationSlug: plan.destinationSlug, locale: plan.locale, guideId, guideVersion: 2,
      approvedAt: '2026-11-25T00:00:00Z' })
  const approvedGuide = '0f0e0d0c-0b0a-4908-8706-050403020100'

  it('links the approved creator guide even when a configured pilot guide exists', async () => {
    const [westKowloon] = reviewedPlans()
    publication.mockResolvedValue(approved(westKowloon!, approvedGuide))
    guideSlug.mockResolvedValue('approved-creator-guide')

    const data = await read(westKowloon!)
    expect(data?.guideHref).toBe('/zh-hk/g/approved-creator-guide')
    expect(data?.source).toBe('approved')
    expect(guide).toHaveBeenCalledWith('approved-creator-guide')
    expect(guide).not.toHaveBeenCalledWith(`guide-${westKowloon!.id}`)
  })

  it('falls back to the configured reviewed guide when no publication is approved', async () => {
    const [westKowloon] = reviewedPlans()
    expect((await read(westKowloon!))?.guideHref).toBe(`/zh-hk/g/guide-${westKowloon!.id}`)
    expect((await read(westKowloon!))?.source).toBe('reviewed')
    expect(publication).toHaveBeenCalledWith(westKowloon!.id)
  })

  it('ignores a publication for another walk, destination or language', async () => {
    const [westKowloon, sculpture] = reviewedPlans()
    for (const mismatch of [
      { ...approved(westKowloon!, approvedGuide), walkId: sculpture!.id },
      { ...approved(westKowloon!, approvedGuide), destinationSlug: 'another-destination' },
      { ...approved(westKowloon!, approvedGuide), locale: 'zh-tw' },
    ]) {
      publication.mockResolvedValue(mismatch)
      const data = await read(westKowloon!)
      expect(data?.guideHref).toBe(`/zh-hk/g/guide-${westKowloon!.id}`)
      expect(data?.source).toBe('reviewed')
      expect(guideSlug).not.toHaveBeenCalled()
    }
  })

  it('keeps the configured guide when the approved guide is no longer published', async () => {
    const [westKowloon] = reviewedPlans()
    publication.mockResolvedValue(approved(westKowloon!, approvedGuide))
    guideSlug.mockResolvedValue(null)
    expect((await read(westKowloon!))?.guideHref).toBe(`/zh-hk/g/guide-${westKowloon!.id}`)
  })

  it('never fails the free route when the publication read fails', async () => {
    const [westKowloon] = reviewedPlans()
    publication.mockRejectedValue(new Error('publication offline'))
    expect(await read(westKowloon!)).toMatchObject({
      guideHref: `/zh-hk/g/guide-${westKowloon!.id}`, source: 'reviewed',
    })
  })
})

describe('editorial article with an approved creator walk', () => {
  const routed = { walkId: 'creator-abcdef123456', destinationSlug: 'west-kowloon', locale: 'zh-hk',
    guideId: '11111111-1111-4111-8111-111111111111', guideVersion: 1, articleSlug: 'creator-article',
    destinationName: '西九文化區', guideTitle: '創作路線' }
  const walk = { id: 'creator-abcdef123456', locale: 'zh-hk', title: '創作路線',
    stops: [{ id: 'stop:guide:a', name: '第一站', detail: 'Walk in.' }] }

  it('resolves the authored walk and its approved guide for an article with no reviewed route', async () => {
    articleWalk.mockResolvedValue(routed)
    guideSlug.mockResolvedValue('creator-guide')
    walkReader.mockResolvedValue({ state: 'ready', walk })
    const data = await readArticlePilotPlan({ locale: 'zh-hk', authoredLocale: 'zh-hk', category: 'destinations', slug: 'creator-article' })
    expect(articleWalk).toHaveBeenCalledWith('creator-article')
    expect(data?.plan).toEqual(walk)
    expect(data?.source).toBe('approved')
    expect(data?.guideHref).toBe('/zh-hk/g/creator-guide')
  })

  it('refuses a wrong locale, a missing approval or an unavailable composition', async () => {
    articleWalk.mockResolvedValue({ ...routed, locale: 'zh-tw' })
    expect(await readArticlePilotPlan({ locale: 'zh-hk', authoredLocale: 'zh-hk', category: 'destinations', slug: 'other-article' })).toBeNull()

    articleWalk.mockResolvedValue(routed)
    expect(await readArticlePilotPlan({ locale: 'zh-hk', authoredLocale: 'zh-hk', category: 'destinations', slug: 'other-article' })).toBeNull()

    walkReader.mockResolvedValue({ state: 'unavailable' })
    expect(await readArticlePilotPlan({ locale: 'zh-hk', authoredLocale: 'zh-hk', category: 'destinations', slug: 'other-article' })).toBeNull()
  })

  it('keeps the reviewed registry route when one exists', async () => {
    const plan = reviewedPlans().find(candidate => candidate.slug.includes('west-kowloon'))!
    articleWalk.mockResolvedValue({ ...routed, walkId: 'creator-other', articleSlug: plan.slug })
    walkReader.mockResolvedValue({ state: 'ready', walk })
    const data = await read(plan)
    expect(data?.plan.id).toBe(plan.id)
    expect(articleWalk).not.toHaveBeenCalled()
  })
})
