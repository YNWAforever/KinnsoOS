// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { rpcMock, createServiceClientMock } = vi.hoisted(() => {
  const rpcMock = vi.fn()
  const createServiceClientMock = vi.fn(() => ({ rpc: rpcMock }))
  return { rpcMock, createServiceClientMock }
})

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: createServiceClientMock,
}))

import { GET } from '@/app/api/cron/booking-reservation-expire/route'

const makeReq = (bearer?: string) => new Request('http://x/api/cron/booking-reservation-expire', {
  headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
})

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = 'fixture-secret'
  rpcMock.mockResolvedValue({ data: { expired: 3 }, error: null })
})

describe('GET /api/cron/booking-reservation-expire', () => {
  it('requires the scheduler bearer secret before creating a service client', async () => {
    expect((await GET(makeReq())).status).toBe(401)
    expect((await GET(makeReq('wrong'))).status).toBe(401)
    expect(createServiceClientMock).not.toHaveBeenCalled()
  })

  it('expires a bounded batch and returns only the count', async () => {
    const response = await GET(makeReq('fixture-secret'))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, expired: 3 })
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith('expire_booking_reservations', { p_limit: 200 })
  })

  it.each([
    { data: null, error: { message: 'private database detail' } },
    { data: null, error: null },
    { data: [], error: null },
    { data: { expired: -1 }, error: null },
    { data: { expired: '3' }, error: null },
  ])('does not report success for an invalid result (%j)', async result => {
    rpcMock.mockResolvedValueOnce(result)
    const response = await GET(makeReq('fixture-secret'))
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ ok: false, error: 'expiry failed' })
  })

  it('hides transport and service-key failures', async () => {
    rpcMock.mockRejectedValueOnce(new Error('private transport detail'))
    const response = await GET(makeReq('fixture-secret'))
    expect(response.status).toBe(500)
    const body = await response.json()
    expect(body).toEqual({ ok: false, error: 'expiry failed' })
    expect(JSON.stringify(body)).not.toContain('private transport detail')
  })
})
