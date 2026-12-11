import { afterEach, describe, expect, it, vi } from 'vitest'
import { LegacyReader } from '../src/reader'
import { Upserter } from '../src/upserter'
import { makeSync } from '../src/sync'
import { legacyPost } from './fixtures/legacyPost'

const cfg = {
  legacy: { host: 'unused', port: 3306, database: 'unused', user: 'unused', password: 'unused' },
  supabaseUrl: 'http://unused.local',
  serviceRoleKey: 'unused',
  cdnBase: 'https://cdn.x',
  legacyTimezone: '+08:00',
}

// In-memory source and destination can change independently between discovery and write.
function fixture() {
  const source = new Map<number, typeof legacyPost.post>()
  const mirror = new Map<number, { legacy_post_id: number; deleted_at: string | null; source_synced_at: string | null }>()
  const live = (id: number) => source.set(id, { ...legacyPost.post, id })
  const mirrored = (id: number) => mirror.set(id, { legacy_post_id: id, deleted_at: null, source_synced_at: '2026-06-11T00:00:00Z' })
  const page = <T>(rows: Map<number,T>, after: number, limit: number) => [...rows.keys()]
    .filter(id => id > after).sort((a,b) => a-b).slice(0,limit).map(id => ({...rows.get(id)!}))
  vi.spyOn(LegacyReader.prototype,'reconciliationPage').mockImplementation(async (after, limit) => page(source,after,limit))
  // Exercise a server row cap below the worker's requested limit.
  vi.spyOn(Upserter.prototype,'reconciliationPage').mockImplementation(async (after, limit) => page(mirror,after,Math.min(3,limit)))
  const read = vi.spyOn(LegacyReader.prototype,'fetchPostBundle').mockImplementation(async id => {
    const post = source.get(id)
    return post ? { ...legacyPost, post: {...post} } : null
  })
  vi.spyOn(LegacyReader.prototype,'livePostExists').mockImplementation(async id => {
    const post = source.get(id)
    return !!post?.published_at && !post.deleted_at
  })
  const withdraw = vi.spyOn(Upserter.prototype,'syncDelete').mockImplementation(async id => {
    const row = mirror.get(id)
    if (row) row.deleted_at = '2026-06-12T00:00:00Z'
  })
  const write = vi.spyOn(Upserter.prototype,'upsert').mockImplementation(async payload => {
    mirrored(payload.article.legacy_post_id!)
    return { skipped: false }
  })
  const sync = makeSync(cfg)
  return { source, mirror, live, mirrored, read, withdraw, write, sync }
}

afterEach(() => vi.restoreAllMocks())

describe('hourly article reconciliation', () => {
  it('recovers lost deletes and unpublishes while paging both catalogs, then replays without writes', async () => {
    const f = fixture()
    for (const id of [1, 4, 5, 8, 10, 17, 1001]) f.mirrored(id)
    for (const id of [1, 5, 6, 8, 17, 18]) f.live(id)
    f.source.get(1)!.deleted_at = '2026-06-12 00:00:00' // lost soft-delete event
    f.source.get(5)!.published_at = null                // lost unpublish
    f.source.get(6)!.published_at = null                // never mirrored draft
    // IDs 4, 10 and 1001 are hard deletes. The last is beyond the last source page.
    f.mirror.get(17)!.deleted_at = '2026-06-09T00:00:00Z' // restored, older than watermark
    const sweep = async () => {
      let cursor: number | null = 0, count = 0
      while (cursor !== null) {
        const r = await f.sync.reconcilePage(cursor)
        count += r.checked
        expect(r.nextAfterId === null || r.nextAfterId > cursor).toBe(true)
        cursor = r.nextAfterId
      }
      return count
    }
    expect(await sweep()).toBe(9)
    expect([...f.mirror.values()].filter(row => !row.deleted_at).map(row => row.legacy_post_id)).toEqual([8,17,18])
    expect(f.read.mock.calls.flat()).not.toContain(8)
    expect(f.mirror.has(6)).toBe(false)
    f.write.mockClear(); f.withdraw.mockClear()
    await sweep()
    expect(f.withdraw).not.toHaveBeenCalled(); expect(f.write).not.toHaveBeenCalled()
    await f.sync.close()
  })

  it('keeps an article republished after discovery and repairs one restored during withdrawal', async () => {
    const f = fixture()
    f.mirrored(1); f.mirrored(2)
    f.read.mockImplementationOnce(async id => {
      f.live(id)
      return { ...legacyPost, post: f.source.get(id)! }
    })
    f.withdraw.mockImplementationOnce(async id => {
      f.live(id) // publication and its webhook completed while the earlier removal was in flight
      f.mirror.get(id)!.deleted_at = '2026-06-12T00:00:00Z'
    })
    expect(await f.sync.reconcilePage(0)).toEqual({ checked:2, withdrawn:0, updated:2, nextAfterId:2 })
    expect(f.withdraw.mock.calls).toEqual([[2]])
    expect([...f.mirror.values()].every(row => row.deleted_at === null)).toBe(true)
    await f.sync.close()
  })

  it('retries the same page after a source error partway through', async () => {
    const f = fixture()
    f.mirrored(11); f.mirrored(12)
    f.read.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('source unavailable'))
    await expect(f.sync.reconcilePage(10)).rejects.toThrow('source unavailable')
    expect(f.mirror.get(12)!.deleted_at).toBeNull()
    expect(await f.sync.reconcilePage(10)).toMatchObject({ nextAfterId:12, withdrawn:1 })
    expect(f.withdraw.mock.calls).toEqual([[11],[12]])
    await f.sync.close()
  })

  it('limits repairs per call and interprets edit times in the configured legacy zone', async () => {
    const f = fixture()
    for (let id = 1; id <= 103; id++) f.live(id)
    // The first two edits straddle midnight UTC, in +08:00 wall time.
    f.mirrored(1); f.mirrored(2)
    f.source.get(1)!.edit_at = '2026-06-11 07:59:59'
    f.source.get(2)!.edit_at = '2026-06-11 08:00:01'
    expect(await f.sync.reconcilePage(0)).toMatchObject({ checked:2, updated:1, nextAfterId:2 })
    expect(f.read.mock.calls).toEqual([[2]])
    expect(await f.sync.reconcilePage(2)).toMatchObject({ checked:100, nextAfterId:102 })
    expect(await f.sync.reconcilePage(102)).toMatchObject({ checked:1, nextAfterId:103 })
    await f.sync.close()
  })
})
