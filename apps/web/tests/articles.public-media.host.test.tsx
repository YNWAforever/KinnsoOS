// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { PilotWalkCard } from '@/components/kinnso/articles/PilotWalkCard'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { getArticleDetailMock, getIndexableArticleLocalesMock, searchArticlesMock, getGuideBySlugMock } = vi.hoisted(() => ({
  getArticleDetailMock: vi.fn(),
  getIndexableArticleLocalesMock: vi.fn(),
  searchArticlesMock: vi.fn(),
  getGuideBySlugMock: vi.fn(),
}))

vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('notFound') } }))
vi.mock('@/lib/articles/queries', () => ({
  getArticleDetail: getArticleDetailMock,
  searchArticles: searchArticlesMock,
  getIndexableArticleLocales: getIndexableArticleLocalesMock,
  getIndexableCategoryLocales: vi.fn(async () => ['en']),
  getYouMayLike: vi.fn(async () => []),
  getStaticArticleParams: vi.fn(async () => []),
}))
vi.mock('@/lib/i18n/dictionaries', () => ({
  getDictionary: vi.fn(async () => ({
    breadcrumb: { home: 'Home', articles: 'Articles' },
    categories: { destinations: 'Destinations', dining: 'Dining', shopping: 'Shopping' },
    article: {
      by: 'By', fallbackNotice: 'Fallback', faqTitle: 'FAQ',
      youMayLike: 'You may like', tableOfContents: 'Contents',
    },
  })),
}))
vi.mock('@/lib/guides/queries', () => ({ getGuideBySlug: getGuideBySlugMock }))
vi.mock('@/components/ArticleBlockRenderer', () => ({ ArticleBlockRenderer: () => null }))
vi.mock('@/components/kinnso/articles/ArticleGuideLinks', () => ({ ArticleGuideLinks: () => null }))
vi.mock('@/components/kinnso/articles/ArticleExperienceLinks', () => ({ ArticleExperienceLinks: () => null }))
vi.mock('@/components/ArticleToc', () => ({ ArticleToc: () => null }))
vi.mock('@/components/ViewPing', () => ({ ViewPing: () => null }))

import ArticleDetailPage, { generateMetadata } from '@/app/[locale]/articles/[category]/[url]/page'
import ArticlesHubPage from '@/app/[locale]/articles/page'

const baseArticle = {
  id: 'a1',
  url: 'kyoto-tea',
  slug: 'kyoto-tea',
  category: 'destination',
  thumbnails: [] as string[],
  authors: [],
  regions: [],
  tag_slugs: [],
  rating: null,
  views: 0,
  published_at: '2026-06-01T00:00:00Z',
  end_at: null,
  edit_at: null,
  is_coupon: false,
  translation: {
    title: 'Kyoto Tea',
    content: [],
    summary: 'Tea houses.',
    meta_title: null,
    meta_description: null,
    og_image: null as string | null,
    faq_title: null,
    locale: 'en',
  },
  faqs: [],
  author: null,
}

const params = Promise.resolve({ locale: 'en', category: 'destinations', url: 'kyoto-tea' })

beforeEach(() => {
  getArticleDetailMock.mockResolvedValue(baseArticle)
  getIndexableArticleLocalesMock.mockResolvedValue(['en'])
  searchArticlesMock.mockResolvedValue({ items: [] })
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

describe('article route media behavior', () => {
  it('withholds FAQ schema for a fallback translation while preserving visible FAQs and its language', async () => {
    getArticleDetailMock.mockResolvedValue({
      ...baseArticle,
      translation: { ...baseArticle.translation, locale: 'ja' },
      faqs: [{ question: 'Where?', answer: 'Kyoto.' }],
    })
    getIndexableArticleLocalesMock.mockResolvedValue(['ja'])

    const { container, getByText } = render(await ArticleDetailPage({ params }))
    const ld = container.querySelector('script[type="application/ld+json"]')?.innerHTML ?? ''

    expect(ld).toContain('"inLanguage":"ja"')
    expect(ld).not.toContain('"@type":"FAQPage"')
    expect(getByText('Where?')).toBeTruthy()
    expect(getByText('Kyoto.')).toBeTruthy()
  })

  it('keeps an indexable current canonical while x-default uses the first preferred genuine locale', async () => {
    getArticleDetailMock.mockResolvedValue({
      ...baseArticle,
      translation: { ...baseArticle.translation, locale: 'ja' },
    })
    getIndexableArticleLocalesMock.mockResolvedValue(['ja', 'zh-tw'])

    const metadata = await generateMetadata({
      params: Promise.resolve({
        locale: 'ja', category: 'destinations', url: 'kyoto-tea',
      }),
    })
    expect(new URL(String(metadata.alternates?.canonical)).pathname).toBe(
      '/ja/articles/destinations/kyoto-tea',
    )
    const languages = metadata.alternates?.languages as Record<string, string>
    expect(Object.keys(languages).sort()).toEqual(['ja', 'x-default', 'zh-tw'])
    expect(new URL(languages['x-default']).pathname).toBe(
      '/zh-tw/articles/destinations/kyoto-tea',
    )
  })

  it('omits invalid media from metadata, JSON-LD, and rendered image src', async () => {
    getArticleDetailMock.mockResolvedValue({
      ...baseArticle,
      thumbnails: ['https://picsum.photos/article.jpg'],
      translation: { ...baseArticle.translation, og_image: 'http://cdn.kinnso.ai/og.jpg' },
    })

    const metadata = await generateMetadata({ params })
    expect((metadata.openGraph as { images: string[] }).images).toEqual([])

    const { container } = render(await ArticleDetailPage({ params }))
    const ld = container.querySelector('script[type="application/ld+json"]')?.innerHTML ?? ''
    expect(ld).not.toContain('picsum.photos')
    expect(container.innerHTML).not.toContain('picsum.photos')
    expect(container.querySelector('[data-media-placeholder="true"]')).toBeTruthy()
  })

  it('uses approved CDN media in metadata, JSON-LD, and the detail hero', async () => {
    const thumbnail = 'https://cdn.kinnso.ai/test/article.jpg'
    const ogImage = 'https://cdn.kinnso.ai/test/article-og.jpg'
    getArticleDetailMock.mockResolvedValue({
      ...baseArticle,
      thumbnails: [thumbnail],
      translation: { ...baseArticle.translation, og_image: ogImage },
    })

    const metadata = await generateMetadata({ params })
    expect((metadata.openGraph as { images: string[] }).images).toEqual([ogImage])

    const { container } = render(await ArticleDetailPage({ params }))
    const ld = container.querySelector('script[type="application/ld+json"]')?.innerHTML ?? ''
    expect(ld).toContain(thumbnail)
    expect(container.innerHTML).toContain('cdn.kinnso.ai')
    expect(container.querySelector('img')).toBeTruthy()
  })
})

describe('article planning pilot', () => {
  const pilotSlugs = {
    'zh-hk': 'kj-tips-must-go-hong-kong-west-kowloon-cultural-district',
    'zh-tw': 'tips-travel-taiwan-taipei-101-info',
  }

  function renderPilot(locale: 'zh-hk' | 'zh-tw', category = 'destinations', authoredLocale = locale, url = pilotSlugs[locale]) {
    getArticleDetailMock.mockResolvedValue({
      ...baseArticle, url, slug: url, translation: { ...baseArticle.translation, locale: authoredLocale },
    })
    getIndexableArticleLocalesMock.mockResolvedValue([authoredLocale])
    return ArticleDetailPage({ params: Promise.resolve({ locale, category, url }) }).then(page => render(page))
  }

  beforeEach(() => {
    getGuideBySlugMock.mockReset()
  })

  it.each([
    ['zh-hk', 'HK', '西九海濱散步路線', 'mplus.org.hk'],
    ['zh-tw', 'TW', '從捷運走到台北 101', 'taipei-101.com.tw'],
  ] as const)('shows the three-stop route and published local guide on %s', async (locale, market, title, officialHost) => {
    vi.stubEnv('KINNSO_ARTICLE_PILOT_MARKETS', 'HK, TW')
    vi.stubEnv(`KINNSO_ARTICLE_PILOT_${market}_GUIDE`, 'published-walk')
    getGuideBySlugMock.mockResolvedValue({ slug: 'published-walk', source: 'db' })
    const { getByRole } = await renderPilot(locale)
    expect(getByRole('heading', { name: title })).toBeTruthy()
    expect(getByRole('complementary', { name: title }).querySelectorAll('ol li')).toHaveLength(3)
    expect(getByRole('link', { name: '查看及收藏路線' }).getAttribute('href')).toBe(`/${locale}/g/published-walk`)
    expect(new URL(getByRole('link', { name: /查看.*(參觀|觀景台)資訊/ }).getAttribute('href')!).hostname).toBe(`www.${officialHost}`)
    expect(getGuideBySlugMock).toHaveBeenCalledExactlyOnceWith('published-walk')
  })

  it.each([
    ['zh-hk', 'zh-tw', '西九海濱散步路線'],
    ['zh-tw', 'zh-hk', '從捷運走到台北 101'],
  ] as const)('saves, resumes and clears a walk through the %s article and hub', async (locale, other, title) => {
    vi.stubEnv('KINNSO_ARTICLE_PILOT_MARKETS', 'HK,TW')
    localStorage.clear()
    const article = await renderPilot(locale)
    const walk = within(article.getByRole('complementary', { name: title }))
    fireEvent.click(walk.getByRole('button', { name: /儲存/ }))
    fireEvent.click(walk.getAllByRole('checkbox')[1])
    expect(walk.getByRole('status').textContent).toContain('1 / 3')
    expect(walk.getByRole('link', { name: /文章首頁/ }).getAttribute('href')).toBe(`/${locale}/articles#article-pilot-plan`)
    article.unmount()

    const differentMarket = render(await ArticlesHubPage({ params: Promise.resolve({ locale: other }) }))
    expect(differentMarket.queryByRole('checkbox')).toBeNull()
    differentMarket.unmount()
    const hub = render(await ArticlesHubPage({ params: Promise.resolve({ locale }) }))
    const resumed = within(hub.getByRole('complementary', { name: title }))
    const stops = resumed.getAllByRole('checkbox') as HTMLInputElement[]
    expect(stops.map(stop => stop.checked)).toEqual([false, true, false])
    fireEvent.click(stops[0])
    fireEvent.click(stops[2])
    expect(resumed.getByRole('status').textContent).toBe('已走完整條路線')
    fireEvent.click(stops[2])
    fireEvent.click(resumed.getByRole('button', { name: '移除已儲存路線' }))
    fireEvent.click(resumed.getByRole('button', { name: '保留路線' }))
    expect(stops[1].checked).toBe(true)
    fireEvent.click(resumed.getByRole('button', { name: '移除已儲存路線' }))
    fireEvent.click(resumed.getByRole('button', { name: '確認移除' }))
    expect(hub.queryByRole('complementary', { name: title })).toBeNull()
    hub.unmount()
    const reopened = await renderPilot(locale)
    fireEvent.click(reopened.getByRole('button', { name: /儲存/ }))
    expect(reopened.getByText('已到訪 0 / 3 站')).toBeTruthy()
    localStorage.clear()
    act(() => window.dispatchEvent(new Event('storage')))
    expect(reopened.queryByRole('checkbox')).toBeNull()
  })

  it('renders directions immediately and enables saving only once the client can accept input', () => {
    const card = <PilotWalkCard plan={{ id: 'loading-walk', locale: 'zh-hk', title: '步行路線', tip: '', visitorInfo: '/', visitorLabel: '參觀資訊', stops: [{ id: 'park', name: '公園', detail: '沿步道前行。' }] }} />
    const html = new DOMParser().parseFromString(renderToString(card), 'text/html')
    expect(html.querySelector('li')?.textContent).toContain('沿步道前行。')
    expect(html.querySelector('button')?.disabled).toBe(true)
    const page = render(card)
    expect(page.getByRole('button', { name: /儲存/ })).toBeEnabled()
  })

  it('keeps directions visible and allows retry when device storage is blocked', async () => {
    vi.stubEnv('KINNSO_ARTICLE_PILOT_MARKETS', 'TW')
    localStorage.clear()
    const page = await renderPilot('zh-tw')
    const walk = within(page.getByRole('complementary', { name: '從捷運走到台北 101' }))
    const save = walk.getByRole('button', { name: /儲存/ })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new DOMException('Blocked', 'SecurityError') })
    fireEvent.click(save)
    expect(walk.getByRole('alert')).toBeTruthy()
    expect(walk.getAllByRole('listitem')).toHaveLength(3)
    expect(walk.queryByRole('checkbox')).toBeNull()
    fireEvent.click(save)
    expect(walk.queryByRole('alert')).toBeNull()
    expect(walk.getAllByRole('checkbox')).toHaveLength(3)
    localStorage.clear()
  })

  it.each([null, { slug: 'another-walk', source: 'db' }, { slug: 'configured-walk', source: 'mock' }])('keeps the walk readable without a confirmed publication (%j)', async result => {
    vi.stubEnv('KINNSO_ARTICLE_PILOT_MARKETS', 'HK')
    vi.stubEnv('KINNSO_ARTICLE_PILOT_HK_GUIDE', 'configured-walk')
    getGuideBySlugMock.mockResolvedValue(result)
    const { getByRole, queryByRole } = await renderPilot('zh-hk')
    expect(getByRole('heading', { name: '西九海濱散步路線' })).toBeTruthy()
    expect(queryByRole('link', { name: '查看及收藏路線' })).toBeNull()
  })

  it('renders the public walk even when its guide lookup fails', async () => {
    vi.stubEnv('KINNSO_ARTICLE_PILOT_MARKETS', 'TW')
    vi.stubEnv('KINNSO_ARTICLE_PILOT_TW_GUIDE', 'configured-walk')
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      getGuideBySlugMock.mockRejectedValue(new Error('guide unavailable'))
      const { getByRole, queryByRole } = await renderPilot('zh-tw')
      expect(getByRole('heading', { name: '從捷運走到台北 101' })).toBeTruthy()
      expect(queryByRole('link', { name: '查看及收藏路線' })).toBeNull()
      expect(errors).toHaveBeenCalledWith('optional-module-failed', { module: 'article-pilot-guide', errorName: 'Error' })
    } finally {
      errors.mockRestore()
    }
  })

  it('defaults to hidden and avoids the guide lookup', async () => {
    vi.stubEnv('KINNSO_ARTICLE_PILOT_MARKETS', undefined)
    vi.stubEnv('KINNSO_ARTICLE_PILOT_HK_GUIDE', 'configured-walk')
    const { queryByRole } = await renderPilot('zh-hk')
    expect(queryByRole('heading', { name: '西九海濱散步路線' })).toBeNull()
    expect(getGuideBySlugMock).not.toHaveBeenCalled()
  })

  it('keeps each market independent and skips fallback translations and ineligible articles', async () => {
    vi.stubEnv('KINNSO_ARTICLE_PILOT_MARKETS', 'HK')
    vi.stubEnv('KINNSO_ARTICLE_PILOT_HK_GUIDE', 'configured-walk')
    const disabled = await renderPilot('zh-tw')
    expect(disabled.queryByRole('heading', { name: '從捷運走到台北 101' })).toBeNull()
    disabled.unmount()
    const fallback = await renderPilot('zh-hk', 'destinations', 'zh-tw')
    expect(fallback.queryByRole('heading', { name: '西九海濱散步路線' })).toBeNull()
    fallback.unmount()
    const feeder = await renderPilot('zh-hk', 'destinations', 'zh-hk', 'hong-kong-travel-guide')
    expect(feeder.queryByRole('heading', { name: '西九海濱散步路線' })).toBeNull()
    expect(getGuideBySlugMock).not.toHaveBeenCalled()
  })
})

describe('article hub categories', () => {
  it('renders populated categories without rendering empty category headings', async () => {
    searchArticlesMock.mockImplementation(async ({ category }: { category: string }) => ({
      items: category === 'destination'
        ? [{ url: 'kyoto-tea', title: 'Kyoto Tea', thumbnails: [], summary: 'Tea houses.' }]
        : [],
    }))

    const { getByRole, queryByRole } = render(await ArticlesHubPage({ params: Promise.resolve({ locale: 'en' }) }))

    expect(getByRole('heading', { name: 'Destinations' })).toBeTruthy()
    expect(getByRole('link', { name: 'Kyoto Tea' })).toBeTruthy()
    expect(queryByRole('heading', { name: 'Dining' })).toBeNull()
    expect(queryByRole('heading', { name: 'Shopping' })).toBeNull()
  })
})
