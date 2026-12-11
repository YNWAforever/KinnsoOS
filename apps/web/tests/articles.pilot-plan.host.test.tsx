// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const { guide } = vi.hoisted(() => ({ guide: vi.fn() }))
vi.mock('@/lib/guides/queries', () => ({ getGuideBySlug: guide, getGuideSlugById: async () => null }))
vi.mock('@/lib/walks/publication', () => ({ getApprovedWalkPublication: async () => null, getArticleWalk: async () => null }))

import { ArticlePilotPlan, readArticlePilotPlan } from '@/components/kinnso/articles/ArticlePilotPlan'
import type { Locale } from '@/lib/i18n/config'
import { reviewedPlans } from '../../journeys/lib/walks/plans'

const cardFor = async (slug: string, locale: Locale) => {
  const data = await readArticlePilotPlan({ locale, authoredLocale: locale, category: 'destinations', slug })
  return data ?? null
}

beforeEach(() => {
  process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW,SG'
  process.env.KINNSO_WALK_NETWORK_DEMO = 'true'
  guide.mockReset().mockResolvedValue(null)
})

afterEach(() => {
  cleanup()
  process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW'
  delete process.env.KINNSO_WALK_NETWORK_DEMO
})

describe('editorial walk card', () => {
  it('renders the route authored by a second article in the same language', async () => {
    const bySlug = (slug: string) => reviewedPlans().find((plan) => plan.slug === slug)!
    const westKowloon = bySlug('kj-tips-must-go-hong-kong-west-kowloon-cultural-district')
    const central = bySlug('demo-central-mid-levels')
    const data = await cardFor(central!.slug, 'zh-hk')
    expect(data?.plan.id).toBe(central!.id)

    render(<ArticlePilotPlan data={data!} />)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(central!.title)
    for (const stop of central!.stops) expect(screen.getByRole('heading', { level: 3, name: stop.name })).toBeTruthy()
    // The first enabled route for the same language must not appear instead.
    expect(screen.queryByText(westKowloon!.title)).toBeNull()
    expect(screen.getByRole('button', { name: '儲存路線到此裝置' })).toBeTruthy()
  })

  it('keeps the two Taipei routes separate', async () => {
    const bySlug = (slug: string) => reviewedPlans().find((plan) => plan.slug === slug)!
    const taipei = bySlug('tips-travel-taiwan-taipei-101-info')
    const dadaocheng = bySlug('demo-dadaocheng')
    const data = await cardFor(dadaocheng!.slug, 'zh-tw')
    expect(data?.plan.id).toBe(dadaocheng!.id)

    render(<ArticlePilotPlan data={data!} />)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(dadaocheng!.title)
    expect(screen.queryByText(taipei!.title)).toBeNull()
  })

  it('renders nothing when the article has no enabled route', async () => {
    expect(await cardFor('tips-travel-taiwan-taipei-101-info', 'zh-hk')).toBeNull()
    expect(guide).not.toHaveBeenCalled()
  })
})
