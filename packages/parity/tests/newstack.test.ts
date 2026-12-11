import { afterEach, describe, it, expect, vi } from 'vitest'
import { createNewStackSource, tallyLocaleCounts } from '../src/sources/newstack'

afterEach(() => vi.unstubAllGlobals())

describe('newstack helpers', () => {
  it('tallies per-locale counts from published articles', () => {
    expect(
      tallyLocaleCounts([
        { url: 'a', category: 'dining', isCoupon: false, locales: ['en', 'zh-hk'] },
        { url: 'b', category: 'dining', isCoupon: false, locales: ['en'] },
      ]),
    ).toEqual({ en: 2, 'zh-hk': 1 })
  })

  it('builds absolute fetch URLs from base + path and trims a trailing slash', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const source = createNewStackSource({
      baseUrl: 'https://live.test/',
      supabaseUrl: 'https://db.test',
      supabaseAnonKey: 'anon',
    })
    await source.status('/en/articles/dining/ramen-guide')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://live.test/en/articles/dining/ramen-guide',
      expect.objectContaining({ redirect: 'manual' }),
    )
  })
})

describe('web sitemap discovery', () => {
  const baseUrl = 'https://live.test'

  function site(responses: Record<string, string | number>) {
    const fetchMock = vi.fn(async (url: string) => {
      const response = responses[url]
      if (response === undefined) throw new Error(`Unexpected fetch: ${url}`)
      return typeof response === 'number' ? new Response('', { status: response }) : new Response(response)
    })
    vi.stubGlobal('fetch', fetchMock)
    return {
      fetchMock,
      source: createNewStackSource({ baseUrl, supabaseUrl: 'https://db.test', supabaseAnonKey: 'anon' }),
    }
  }

  it('reads the advertised shard and index children and counts page paths once', async () => {
    const { fetchMock, source } = site({
      [`${baseUrl}/robots.txt`]: `User-agent: *\r\nSitemap: ${baseUrl}/sitemap/0.xml\r\nsitemap: /content-index.xml\r\n`,
      [`${baseUrl}/sitemap/0.xml`]: `<?xml version="1.0"?><urlset><url><loc>${baseUrl}/en</loc></url></urlset>`,
      [`${baseUrl}/content-index.xml`]: '<sitemapindex><sitemap><loc>/sitemap/0.xml</loc></sitemap><sitemap><loc>/sitemap/1.xml</loc></sitemap></sitemapindex>',
      [`${baseUrl}/sitemap/1.xml`]: `<urlset><url><loc>${baseUrl}/en</loc></url><url><loc>${baseUrl}/zh-hk</loc></url></urlset>`,
    })
    expect(await source.sitemapUrls()).toEqual(new Set(['/en', '/zh-hk']))
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${baseUrl}/robots.txt`, `${baseUrl}/sitemap/0.xml`, `${baseUrl}/content-index.xml`, `${baseUrl}/sitemap/1.xml`,
    ])
  })

  it('uses the conventional path when robots.txt advertises no sitemap', async () => {
    const { source } = site({
      [`${baseUrl}/robots.txt`]: 404,
      [`${baseUrl}/sitemap.xml`]: `<urlset><url><loc>${baseUrl}/en</loc></url></urlset>`,
    })
    expect(await source.sitemapUrls()).toEqual(new Set(['/en']))
  })

  it('reports a broken advertised sitemap even when the conventional path exists', async () => {
    const { source } = site({
      [`${baseUrl}/robots.txt`]: 'Sitemap: /sitemap/0.xml',
      [`${baseUrl}/sitemap/0.xml`]: 404,
      [`${baseUrl}/sitemap.xml`]: `<urlset><url><loc>${baseUrl}/en</loc></url></urlset>`,
    })
    await expect(source.sitemapUrls()).rejects.toThrow('/sitemap/0.xml returned HTTP 404')
  })

  it('fences off-site sitemap references before fetching', async () => {
    const { fetchMock, source } = site({
      [`${baseUrl}/robots.txt`]: 'Sitemap: /sitemap.xml',
      [`${baseUrl}/sitemap.xml`]: '<sitemapindex><sitemap><loc>https://other.test/sitemap.xml</loc></sitemap></sitemapindex>',
    })
    await expect(source.sitemapUrls()).rejects.toThrow('sitemap reference is outside the web origin')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
