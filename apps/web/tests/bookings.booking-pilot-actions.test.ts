import { beforeEach, describe, expect, it, vi } from 'vitest'

const { rpcMock, clientMock, revalidate } = vi.hoisted(() => ({
  rpcMock: vi.fn(), clientMock: vi.fn(), revalidate: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: clientMock }))
vi.mock('next/cache', () => ({ revalidatePath: revalidate }))

import { grantBookingPilotApproval, revokeBookingPilotApproval } from '@/lib/bookings/booking-pilot-actions'

const travelerUserId = '041aa10c-d8ec-45dd-ad4c-55edd60b1aa4'
const availabilityId = 'de9a928d-d8c1-47b0-89bb-f6cd8f139ab1'
const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}
const validGrant = {
  travelerEmail: ' Traveler@Example.com ', availabilityId, seatLimit: '2',
  approvalReference: 'STAGE9-001', expiresInHours: '24', reason: 'Approved pilot',
}

beforeEach(() => {
  vi.resetAllMocks()
  clientMock.mockResolvedValue({ rpc: rpcMock })
  rpcMock.mockResolvedValue({ data: { travelerUserId, availabilityId }, error: null })
})

describe('booking pilot approval actions', () => {
  it('submits a bounded approval to the database and revalidates the console', async () => {
    expect(await grantBookingPilotApproval('en', form(validGrant))).toEqual({ ok: true, travelerUserId })
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith('admin_set_booking_pilot_approval', {
      p_traveler_email: 'Traveler@Example.com', p_availability_id: availabilityId, p_seat_limit: 2,
      p_approval_reference: 'STAGE9-001', p_expires_in_hours: 24, p_reason: 'Approved pilot',
    })
    expect(revalidate).toHaveBeenCalledExactlyOnceWith('/en/admin/bookings/pilot')
  })

  it.each([
    { travelerEmail: 'not-an-email' }, { availabilityId: 'bad' }, { seatLimit: '0' }, { seatLimit: '11' },
    { expiresInHours: '0' }, { expiresInHours: '169' }, { approvalReference: '' }, { reason: '' },
  ])('rejects invalid approval details before RPC: %j', async patch => {
    expect((await grantBookingPilotApproval('en', form({ ...validGrant, ...patch }))).ok).toBe(false)
    expect(clientMock).not.toHaveBeenCalled()
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it.each([
    ['forbidden', /Ops admin/], ['pilot_traveler_not_eligible', /active non-anonymous/],
    ['pilot_slot_unavailable', /open, future slot/],
  ])('surfaces a safe database refusal for %s', async (message, expected) => {
    rpcMock.mockResolvedValueOnce({ data: null, error: { message } })
    const result = await grantBookingPilotApproval('en', form(validGrant))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.form?.[0]).toMatch(expected)
    expect(revalidate).not.toHaveBeenCalled()
  })

  it('revokes only a valid approval key with a reason', async () => {
    rpcMock.mockResolvedValueOnce({ data: true, error: null })
    expect(await revokeBookingPilotApproval('en', travelerUserId, availabilityId, form({ reason: 'Withdraw' })))
      .toEqual({ ok: true, travelerUserId })
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith('admin_revoke_booking_pilot_approval', {
      p_traveler_user_id: travelerUserId, p_availability_id: availabilityId, p_reason: 'Withdraw',
    })
    expect(revalidate).toHaveBeenCalledExactlyOnceWith('/en/admin/bookings/pilot')
    vi.resetAllMocks()
    expect((await revokeBookingPilotApproval('en', travelerUserId, availabilityId, form({ reason: ' ' }))).ok).toBe(false)
    expect(clientMock).not.toHaveBeenCalled()
  })
})
