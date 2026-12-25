// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  resolveConfiguredProductStateMock,
  createSupabaseServerClientMock,
  validateCheckoutInputMock,
  getStripeClientMock,
  getUserMock,
  serverRpcMock,
  rpcMock,
  getExperienceByIdMock,
  sessionsCreateMock,
  sessionsExpireMock,
  getGuideBySlugMock,
} = vi.hoisted(() => ({
  resolveConfiguredProductStateMock: vi.fn(),
  createSupabaseServerClientMock: vi.fn(),
  validateCheckoutInputMock: vi.fn(),
  getStripeClientMock: vi.fn(),
  getUserMock: vi.fn(),
  serverRpcMock: vi.fn(),
  rpcMock: vi.fn(),
  getExperienceByIdMock: vi.fn(),
  sessionsCreateMock: vi.fn(),
  sessionsExpireMock: vi.fn(),
  getGuideBySlugMock: vi.fn(),
}))

vi.mock('@/lib/product-state', () => ({ resolveConfiguredProductState: resolveConfiguredProductStateMock }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: createSupabaseServerClientMock }))
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({ rpc: rpcMock }) }))
vi.mock('@/lib/experiences/booking-validation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/experiences/booking-validation')>()
  return {
    ...actual,
    validateCheckoutInput: (...args: Parameters<typeof actual.validateCheckoutInput>) => {
      validateCheckoutInputMock(...args)
      return actual.validateCheckoutInput(...args)
    },
  }
})
vi.mock('@/lib/experiences/public-queries', () => ({ getExperienceById: getExperienceByIdMock }))
vi.mock('@/lib/http/client-ip', () => ({ getClientIp: vi.fn() }))
vi.mock('@/lib/stripe/client', () => ({
  getStripeClient: getStripeClientMock,
  toStripeAmount: (amount: number) => Math.round(amount * 100),
}))
vi.mock('@/lib/guides/queries', () => ({ getGuideBySlug: getGuideBySlugMock }))

import { createCheckoutSessionAction } from '@/lib/experiences/booking-actions'

const experience = {
  id: 'exp1', slug: 'tokyo-crawl', title: 'Tokyo Crawl', summary: null, description: null,
  city: 'Tokyo', priceAmount: 1200, currency: 'HKD', durationMinutes: 180, coverUrl: null,
  publishedAt: null, merchant: { slug: 'sunrise', companyName: 'Sunrise Stays HK' },
}
const openAvailability = { id: 'avail1', remaining: 8 }
const expiresAt = 1900000000
const reservation = {
  bookingId: 'b1', expiresAt, unitAmount: 1200, totalAmount: 2400, currency: 'HKD', qty: 2,
}
const stripeSession = {
  id: 'cs_123', url: 'https://checkout.stripe.com/cs_123', expires_at: expiresAt,
}

function defaultRpc(name: string) {
  if (name === 'check_and_increment_checkout_rate_limit') return Promise.resolve({ data: true, error: null })
  if (name === 'reserve_booking_checkout') return Promise.resolve({ data: reservation, error: null })
  if (name === 'attach_booking_checkout_session') return Promise.resolve({ data: { bookingId: 'b1' }, error: null })
  if (name === 'release_booking_reservation') return Promise.resolve({ data: { bookingId: 'b1' }, error: null })
  return Promise.resolve({ data: null, error: null })
}

function mockAvailabilityLookup(row: { id: string; remaining: number } | null) {
  serverRpcMock.mockImplementation((name: string) => name === 'list_my_booking_pilot_slots'
    ? Promise.resolve({ data: [{ availability_id: 'avail1', seats_left: 3 }], error: null })
    : Promise.resolve({ data: row ? [row] : [], error: null }))
}

function overrideRpc(name: string, result: unknown) {
  rpcMock.mockImplementation((called: string) => called === name
    ? Promise.resolve(result)
    : defaultRpc(called))
}

beforeEach(() => {
  vi.clearAllMocks()
  resolveConfiguredProductStateMock.mockReturnValue({ agentLive: true, bookingLive: true })
  createSupabaseServerClientMock.mockResolvedValue({
    auth: { getUser: getUserMock },
    rpc: serverRpcMock,
  })
  getUserMock.mockResolvedValue({ data: { user: { id: 'u1', email: 'traveler@example.com' } } })
  mockAvailabilityLookup(openAvailability)
  getExperienceByIdMock.mockResolvedValue(experience)
  getStripeClientMock.mockReturnValue({
    checkout: { sessions: { create: sessionsCreateMock, expire: sessionsExpireMock } },
  })
  sessionsCreateMock.mockResolvedValue(stripeSession)
  sessionsExpireMock.mockResolvedValue({ id: 'cs_123', status: 'expired' })
  getGuideBySlugMock.mockReset()
  rpcMock.mockImplementation(defaultRpc)
  process.env.NEXT_PUBLIC_SITE_URL = 'https://www.kinnso.ai'
})

describe('createCheckoutSessionAction', () => {
  it('returns before any service, Stripe or availability work when booking is off', async () => {
    resolveConfiguredProductStateMock.mockReturnValue({ agentLive: true, bookingLive: false })
    const result = await createCheckoutSessionAction(
      'exp1', { availabilityId: 'avail1', qty: '1' },
      { locale: 'en', sourceSurface: 'guide', guideSlug: 'kyoto-tea' },
    )
    expect(result).toEqual({ ok: false, errors: { form: ['Something went wrong. Please try again.'] } })
    expect(createSupabaseServerClientMock).not.toHaveBeenCalled()
    expect(getUserMock).not.toHaveBeenCalled()
    expect(rpcMock).not.toHaveBeenCalled()
    expect(getStripeClientMock).not.toHaveBeenCalled()
    expect(sessionsCreateMock).not.toHaveBeenCalled()
  })

  it('rejects invalid input before rate limiting, reservation or Stripe', async () => {
    expect((await createCheckoutSessionAction('exp1', { availabilityId: '', qty: '1' }, { locale: 'en' })).ok).toBe(false)
    expect((await createCheckoutSessionAction('exp1', { availabilityId: 'avail1', qty: null } as never, { locale: 'en' })).ok).toBe(false)
    expect(rpcMock).not.toHaveBeenCalled()
    expect(sessionsCreateMock).not.toHaveBeenCalled()
  })

  it('stops before reservation when rate limited or the quota transport fails', async () => {
    overrideRpc('check_and_increment_checkout_rate_limit', { data: false, error: null })
    expect((await createCheckoutSessionAction('exp1', { availabilityId: 'avail1', qty: '1' }, { locale: 'en' })).ok).toBe(false)
    rpcMock.mockRejectedValueOnce(new Error('quota unavailable'))
    expect((await createCheckoutSessionAction('exp1', { availabilityId: 'avail1', qty: '1' }, { locale: 'en' })).ok).toBe(false)
    expect(rpcMock).toHaveBeenCalledTimes(2)
    expect(sessionsCreateMock).not.toHaveBeenCalled()
  })

  it.each([
    ['missing', null],
    ['over remaining', { id: 'avail1', remaining: 1 }],
  ])('rejects a %s availability before reserving', async (_name, row) => {
    mockAvailabilityLookup(row)
    const result = await createCheckoutSessionAction('exp1', { availabilityId: 'avail1', qty: '2' }, { locale: 'en' })
    expect(result.ok).toBe(false)
    expect(rpcMock).not.toHaveBeenCalledWith('reserve_booking_checkout', expect.anything())
    expect(sessionsCreateMock).not.toHaveBeenCalled()
  })

  it('reserves, creates Stripe with the database deadline, attaches the session and returns its URL', async () => {
    mockAvailabilityLookup(openAvailability)
    const result = await createCheckoutSessionAction('exp1', { availabilityId: 'avail1', qty: '2' }, { locale: 'en' })

    expect(result).toEqual({ ok: true, checkoutUrl: 'https://checkout.stripe.com/cs_123' })
    expect(serverRpcMock).toHaveBeenNthCalledWith(1, 'list_my_booking_pilot_slots', { p_experience_id: 'exp1' })
    expect(rpcMock).toHaveBeenCalledWith('reserve_booking_checkout', {
      p_experience_id: 'exp1',
      p_availability_id: 'avail1',
      p_qty: 2,
      p_traveler_user_id: 'u1',
      p_guest_email: null,
      p_source_surface: 'experience_page',
      p_creator_id: null,
      p_guide_id: null,
    })
    expect(sessionsCreateMock).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'payment',
      customer_email: 'traveler@example.com',
      expires_at: expiresAt,
      line_items: [expect.objectContaining({
        quantity: 2,
        price_data: expect.objectContaining({ currency: 'hkd', unit_amount: 120000 }),
      })],
    }))
    expect(rpcMock).toHaveBeenCalledWith('attach_booking_checkout_session', {
      p_booking_id: 'b1',
      p_stripe_checkout_session_id: 'cs_123',
      p_stripe_expires_at: expiresAt,
    })
    const reserveOrder = rpcMock.mock.invocationCallOrder[1]
    const stripeOrder = sessionsCreateMock.mock.invocationCallOrder[0]
    const attachOrder = rpcMock.mock.invocationCallOrder[2]
    expect(reserveOrder).toBeLessThan(stripeOrder)
    expect(stripeOrder).toBeLessThan(attachOrder)
    expect(getGuideBySlugMock).not.toHaveBeenCalled()
  })

  it.each([
    ['article', 'article', 'article', null, null],
    ['agent', 'agent', 'agent', null, null],
    ['unrecognized', 'not-a-real-value', 'experience_page', null, null],
    ['missing guide', 'guide', 'experience_page', null, null],
    ['resolved guide', 'guide', 'guide', 'c1', 'g1'],
  ])('passes server-resolved attribution for %s', async (_name, requested, expectedSurface, creatorId, guideId) => {
    mockAvailabilityLookup(openAvailability)
    getGuideBySlugMock.mockResolvedValue(guideId ? { id: guideId, creatorId } : null)
    const result = await createCheckoutSessionAction(
      'exp1', { availabilityId: 'avail1', qty: '2' },
      { locale: 'en', sourceSurface: requested, guideSlug: guideId ? 'kyoto-tea' : 'none' },
    )
    expect(result.ok).toBe(true)
    expect(rpcMock).toHaveBeenCalledWith('reserve_booking_checkout', expect.objectContaining({
      p_source_surface: expectedSurface,
      p_creator_id: creatorId,
      p_guide_id: guideId,
    }))
  })

  it('degrades to experience_page when guide lookup throws', async () => {
    mockAvailabilityLookup(openAvailability)
    getGuideBySlugMock.mockRejectedValue(new Error('network blip'))
    const result = await createCheckoutSessionAction(
      'exp1', { availabilityId: 'avail1', qty: '1' },
      { locale: 'en', sourceSurface: 'guide', guideSlug: 'kyoto-tea' },
    )
    expect(result.ok).toBe(true)
    expect(rpcMock).toHaveBeenCalledWith('reserve_booking_checkout', expect.objectContaining({
      p_source_surface: 'experience_page', p_creator_id: null, p_guide_id: null,
    }))
  })

  it.each([
    { data: { user: null } },
    { data: { user: { id: 'u1', is_anonymous: true } } },
    { data: { user: { id: 'u1' } }, error: { message: 'invalid session' } },
  ])('rejects guests and invalid sessions before any checkout work: %j', async auth => {
    getUserMock.mockResolvedValueOnce(auth)
    const result = await createCheckoutSessionAction(
      'exp1', { availabilityId: 'avail1', qty: '1', guestEmail: 'guest@example.com' }, { locale: 'en' },
    )
    expect(result.ok).toBe(false)
    expect(serverRpcMock).not.toHaveBeenCalled()
    expect(rpcMock).not.toHaveBeenCalled()
    expect(getStripeClientMock).not.toHaveBeenCalled()
  })

  it.each([
    { data: [], error: null },
    { data: [{ availability_id: 'other', seats_left: 2 }], error: null },
    { data: [{ availability_id: 'avail1', seats_left: 1 }], error: null },
    { data: [{ availability_id: 'avail1', seats_left: '2' }], error: null },
    { data: [{ availability_id: 'avail1', seats_left: 2 }], error: { message: 'unavailable' } },
    { data: null, error: null },
  ])('requires a current approval for this slot and quantity: %j', async decision => {
    serverRpcMock.mockResolvedValueOnce(decision)
    const input = { availabilityId: 'avail1', qty: '2', travelerUserId: 'someone-else', pilot: true }
    expect((await createCheckoutSessionAction('exp1', input, { locale: 'en' })).ok).toBe(false)
    expect(serverRpcMock).toHaveBeenCalledExactlyOnceWith('list_my_booking_pilot_slots', { p_experience_id: 'exp1' })
    expect(getExperienceByIdMock).not.toHaveBeenCalled()
    expect(rpcMock).not.toHaveBeenCalled()
    expect(getStripeClientMock).not.toHaveBeenCalled()
  })

  it('fails closed on a thrown auth or pilot lookup', async () => {
    getUserMock.mockRejectedValueOnce(new Error('auth unavailable'))
    expect((await createCheckoutSessionAction('exp1', { availabilityId: 'avail1', qty: '1' }, { locale: 'en' })).ok).toBe(false)
    serverRpcMock.mockRejectedValueOnce(new Error('pilot unavailable'))
    expect((await createCheckoutSessionAction('exp1', { availabilityId: 'avail1', qty: '1' }, { locale: 'en' })).ok).toBe(false)
    expect(rpcMock).not.toHaveBeenCalled()
    expect(sessionsCreateMock).not.toHaveBeenCalled()
  })

  it.each([
    ['not_enough_spots', 'Not enough spots left for that date'],
    ['availability_unavailable', 'That date is no longer available'],
    ['experience_unavailable', 'Experience not found'],
    ['booking_pilot_denied', 'Something went wrong. Please try again.'],
    ['unexpected', 'Something went wrong. Please try again.'],
  ])('maps a reservation refusal (%s) without calling Stripe', async (message, expected) => {
    mockAvailabilityLookup(openAvailability)
    overrideRpc('reserve_booking_checkout', { data: null, error: { message } })
    expect(await createCheckoutSessionAction('exp1', { availabilityId: 'avail1', qty: '1' }, { locale: 'en' }))
      .toEqual({ ok: false, errors: { form: [expected] } })
    expect(sessionsCreateMock).not.toHaveBeenCalled()
    expect(sessionsExpireMock).not.toHaveBeenCalled()
  })

  it('rejects a malformed reservation before contacting Stripe', async () => {
    mockAvailabilityLookup(openAvailability)
    overrideRpc('reserve_booking_checkout', { data: { bookingId: 'b1' }, error: null })
    expect((await createCheckoutSessionAction('exp1', { availabilityId: 'avail1', qty: '1' }, { locale: 'en' })).ok).toBe(false)
    expect(sessionsCreateMock).not.toHaveBeenCalled()
  })

  it('releases the reservation if Stripe creation fails', async () => {
    mockAvailabilityLookup(openAvailability)
    sessionsCreateMock.mockRejectedValueOnce(new Error('provider unavailable'))
    expect((await createCheckoutSessionAction('exp1', { availabilityId: 'avail1', qty: '1' }, { locale: 'en' })).ok).toBe(false)
    expect(rpcMock).toHaveBeenCalledWith('release_booking_reservation', { p_booking_id: 'b1' })
    expect(rpcMock).not.toHaveBeenCalledWith('attach_booking_checkout_session', expect.anything())
    expect(sessionsExpireMock).not.toHaveBeenCalled()
  })

  it.each([
    { expires_at: expiresAt + 1, url: 'https://checkout.stripe.com/cs_123' },
    { expires_at: expiresAt, url: null },
  ])('expires an invalid provider session and releases the hold', async (patch) => {
    mockAvailabilityLookup(openAvailability)
    sessionsCreateMock.mockResolvedValueOnce({ ...stripeSession, ...patch })
    expect((await createCheckoutSessionAction('exp1', { availabilityId: 'avail1', qty: '1' }, { locale: 'en' })).ok).toBe(false)
    expect(sessionsExpireMock).toHaveBeenCalledWith('cs_123')
    expect(rpcMock).toHaveBeenCalledWith('release_booking_reservation', { p_booking_id: 'b1' })
    expect(rpcMock).not.toHaveBeenCalledWith('attach_booking_checkout_session', expect.anything())
  })

  it('expires the provider session and releases the hold when attachment fails', async () => {
    mockAvailabilityLookup(openAvailability)
    rpcMock.mockImplementation((name: string) => name === 'attach_booking_checkout_session'
      ? Promise.resolve({ data: null, error: { message: 'reservation_not_attachable' } })
      : defaultRpc(name))
    expect((await createCheckoutSessionAction('exp1', { availabilityId: 'avail1', qty: '1' }, { locale: 'en' })).ok).toBe(false)
    expect(sessionsExpireMock).toHaveBeenCalledWith('cs_123')
    expect(rpcMock).toHaveBeenCalledWith('release_booking_reservation', { p_booking_id: 'b1' })
  })

  it('does not release a hold unless Stripe confirmed the session was expired', async () => {
    mockAvailabilityLookup(openAvailability)
    sessionsExpireMock.mockRejectedValueOnce(new Error('provider unavailable'))
    rpcMock.mockImplementation((name: string) => name === 'attach_booking_checkout_session'
      ? Promise.resolve({ data: null, error: { message: 'reservation_not_attachable' } })
      : defaultRpc(name))
    expect((await createCheckoutSessionAction('exp1', { availabilityId: 'avail1', qty: '1' }, { locale: 'en' })).ok).toBe(false)
    expect(rpcMock).not.toHaveBeenCalledWith('release_booking_reservation', expect.anything())
  })
})
