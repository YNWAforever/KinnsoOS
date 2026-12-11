const MAX_SITEMAPS = 128
const XML_ENTITIES: Record<string, string> = { amp: '&', apos: "'", gt: '>', lt: '<', quot: '"' }

export async function readWebSitemap(base: string, headers: HeadersInit): Promise<Set<string>> {
  const origin = new URL(base).origin
  const signal = AbortSignal.timeout(30_000)
  const visited = new Set<string>()
  const pages = new Set<string>()

  function sameOriginUrl(value: string, parent: string): URL {
    const url = new URL(value, parent)
    if (!url.href.startsWith(`${origin}/`)) {
      throw new Error('A sitemap reference is outside the web origin or contains credentials')
    }
    url.hash = ''
    return url
  }

  async function readDocument(start: URL) {
    let url = start
    for (let hop = 0; hop < 5; hop++) {
      const response = await fetch(url.href, { headers, redirect: 'manual', signal })
      if (![301, 302, 303, 307, 308].includes(response.status)) return { url, response }
      const location = response.headers.get('location')
      if (!location) throw new Error(`${url.pathname} redirects without a location`)
      url = sameOriginUrl(location, url.href)
    }
    throw new Error(`${start.pathname} exceeds the sitemap redirect limit`)
  }

  async function visit(url: URL): Promise<void> {
    if (visited.has(url.href)) return
    if (visited.size >= MAX_SITEMAPS) throw new Error('Web sitemap document limit exceeded')
    visited.add(url.href)

    const { url: servedUrl, response } = await readDocument(url)
    if (!response.ok) throw new Error(`${servedUrl.pathname} returned HTTP ${response.status}`)
    const xml = (await response.text()).replace(/<!--[\s\S]*?-->/g, '').trim()
    const root = /^(?:<\?xml[\s\S]*?\?>\s*)?<(urlset|sitemapindex)(?:\s|>)/.exec(xml)?.[1]
    if (!root || !xml.endsWith(`</${root}>`)) throw new Error(`${servedUrl.pathname} is not a URL sitemap or sitemap index`)

    for (const match of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
      const value = match[1].replace(/&(amp|apos|gt|lt|quot);/g, (_, entity: string) => XML_ENTITIES[entity])
      const location = sameOriginUrl(value, servedUrl.href)
      if (root === 'sitemapindex') await visit(location)
      else pages.add(location.pathname)
    }
  }

  const { url: robotsUrl, response: robots } = await readDocument(new URL('/robots.txt', origin))
  if (!robots.ok && robots.status !== 404) throw new Error(`${robotsUrl.pathname} returned HTTP ${robots.status}`)
  const declarations = robots.ok
    ? [...(await robots.text()).matchAll(/^[ \t]*sitemap[ \t]*:[ \t]*(\S+)/gim)].map(match => match[1])
    : []
  for (const declaration of declarations.length ? declarations : ['/sitemap.xml']) {
    await visit(sameOriginUrl(declaration, robotsUrl.href))
  }
  if (!pages.size) throw new Error('Web sitemap contains no page URLs')
  return pages
}
