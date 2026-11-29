import { afterEach, describe, expect, it, vi } from 'vitest'
import { revalidate } from '../src/revalidate'

const configure = () => { process.env.REVALIDATE_BASE_URL = 'https://web.test'; process.env.REVALIDATE_SECRET = 'secret' }
afterEach(() => { delete process.env.REVALIDATE_BASE_URL; delete process.env.REVALIDATE_SECRET })

describe('editorial cache refresh', () => {
  it('retries only failed paths and reports success once each is cached', async () => {
    configure()
    const seen: string[] = []
    let first = true
    const fake = vi.fn(async (_url: string, init: RequestInit) => {
      const path = JSON.parse(String(init.body)).path as string
      seen.push(path)
      if (path === '/zh-hk/articles' && first) { first = false; return new Response(null, { status: 503 }) }
      return new Response(null, { status: 200 })
    })
    const result = await revalidate(['/articles', '/zh-hk/articles', '/zh-hk/articles'], { fetch: fake as unknown as typeof fetch })
    expect(result).toEqual({ attempted: 3, failed: [], skipped: false })
    expect(seen).toEqual(['/articles', '/zh-hk/articles', '/zh-hk/articles'])
  })

  it('returns permanent failures after the retry and ignores unconfigured or unsafe paths', async () => {
    configure()
    const fake = vi.fn(async () => new Response(null, { status: 500 }))
    const failed = await revalidate(['/articles', '/articles', 'not-a-path', '//evil.test/x'], { fetch: fake as unknown as typeof fetch })
    expect(failed).toEqual({ attempted: 2, failed: ['/articles'], skipped: false })
    delete process.env.REVALIDATE_BASE_URL
    expect(await revalidate(['/articles'])).toEqual({ attempted: 0, failed: [], skipped: true })
    expect(fake).toHaveBeenCalledTimes(2)
  })
})
