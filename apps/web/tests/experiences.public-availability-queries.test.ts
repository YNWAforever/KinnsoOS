// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }))
vi.mock('@/lib/supabase/public', () => ({
  createSupabasePublicClient: () => ({ rpc: rpcMock }),
}))

import { listPublicAvailability } from '@/lib/experiences/public-availability-queries'

beforeEach(() => rpcMock.mockReset())

describe('listPublicAvailability', () => {
  it('returns remaining seats after confirmed bookings and active holds', async () => {
    rpcMock.mockResolvedValue({
      data: [{ id: 'a1', date: '2026-08-01', remaining: 7 }],
      error: null,
    })
    const rows = await listPublicAvailability('exp1')
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith('list_public_availability', { p_experience_id: 'exp1' })
    expect(rows).toEqual([{ id: 'a1', date: '2026-08-01', remaining: 7 }])
  })

  it('clamps remaining to zero rather than going negative', async () => {
    rpcMock.mockResolvedValue({
      data: [{ id: 'a1', date: '2026-08-01', remaining: -1 }],
      error: null,
    })
    const rows = await listPublicAvailability('exp1')
    expect(rows[0].remaining).toBe(0)
  })

  it('propagates errors', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'boom' } })
    await expect(listPublicAvailability('exp1')).rejects.toBeTruthy()
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith('list_public_availability', { p_experience_id: 'exp1' })
  })
})
