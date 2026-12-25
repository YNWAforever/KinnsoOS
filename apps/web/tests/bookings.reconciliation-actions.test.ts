import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getClaims, preflight, submit, retrieve, stripeClient } = vi.hoisted(() => {
  const retrieve = vi.fn()
  return { getClaims: vi.fn(), preflight: vi.fn(), submit: vi.fn(), retrieve,
    stripeClient: vi.fn(() => ({ checkout: { sessions: { retrieve } } })) }
})

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getClaims },
    rpc: (method: string, args: unknown) => ({ maybeSingle: () => preflight(method, args) }),
  }),
}))
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({ rpc: submit }) }))
vi.mock('@/lib/stripe/client', () => ({ getStripeClient: stripeClient }))

import { reconcileHeldBookingCallback } from '@/lib/bookings/reconciliation-actions'

const bookingId = '97159849-4a03-4fc7-b840-05529f4f0990'
const sessionId = '2a5a5d06-842a-420f-baaf-9ddd0d7064d6'
const checkout = { id: 'cs_fixture', payment_intent: 'pi_fixture', mode: 'payment', status: 'complete',
  payment_status: 'paid', amount_total: 20000, currency: 'hkd' }

beforeEach(() => {
  vi.resetAllMocks()
  stripeClient.mockImplementation(() => ({ checkout: { sessions: { retrieve } } }))
  getClaims.mockResolvedValue({ data: { claims: { session_id: sessionId } }, error: null })
  preflight.mockResolvedValue({ data: { checkout_id: checkout.id, payment_intent_id: checkout.payment_intent }, error: null })
  retrieve.mockResolvedValue(checkout)
  submit.mockResolvedValue({ data: { outcome: 'confirmed' }, error: null })
})

describe('reconcileHeldBookingCallback', () => {
  it('uses only server-bound Stripe facts and the verified Ops session', async () => {
    const result = await reconcileHeldBookingCallback(bookingId, '  Checked Checkout session  ')
    expect(result).toEqual({ ok: true, outcome: 'confirmed' })
    expect(preflight).toHaveBeenCalledExactlyOnceWith('get_held_booking_callback_reference', { p_booking_id: bookingId })
    expect(retrieve).toHaveBeenCalledExactlyOnceWith(checkout.id, {}, { timeout: 10_000, maxNetworkRetries: 0 })
    expect(submit).toHaveBeenCalledExactlyOnceWith('reconcile_held_booking_callback', {
      p_booking_id: bookingId,
      p_ops_session_id: sessionId,
      p_checkout_id: checkout.id,
      p_payment_intent_id: checkout.payment_intent,
      p_amount_total: checkout.amount_total,
      p_currency: checkout.currency,
      p_reason: 'Checked Checkout session',
    })
  })

  it('rejects invalid input before touching Stripe or the database', async () => {
    expect((await reconcileHeldBookingCallback('cs_other', 'Reviewed')).ok).toBe(false)
    expect((await reconcileHeldBookingCallback(bookingId, ' ')).ok).toBe(false)
    expect(getClaims).not.toHaveBeenCalled()
    expect(stripeClient).not.toHaveBeenCalled()
  })

  it('does not contact Stripe if session verification or the admin preflight fails', async () => {
    getClaims.mockResolvedValueOnce({ data: null, error: { message: 'invalid' } })
    expect((await reconcileHeldBookingCallback(bookingId, 'Reviewed')).ok).toBe(false)
    expect(preflight).not.toHaveBeenCalled()
    preflight.mockResolvedValueOnce({ data: null, error: { code: '42501' } })
    expect((await reconcileHeldBookingCallback(bookingId, 'Reviewed')).ok).toBe(false)
    expect(stripeClient).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
  })

  it('reports a changed hold without contacting Stripe', async () => {
    preflight.mockResolvedValueOnce({ data: null, error: null })
    expect(await reconcileHeldBookingCallback(bookingId, 'Reviewed')).toEqual({ ok: true, outcome: 'no_longer_held' })
    expect(retrieve).not.toHaveBeenCalled()
  })

  it.each([
    { id: 'cs_other' },
    { payment_intent: 'pi_other' },
    { status: 'open' },
    { payment_status: 'unpaid' },
    { mode: 'setup' },
    { amount_total: null },
    { amount_total: 0 },
    { currency: 'hkd,usd' },
  ])('does not change the booking if Stripe returns incompatible facts (%j)', async (patch) => {
    retrieve.mockResolvedValueOnce({ ...checkout, ...patch })
    expect((await reconcileHeldBookingCallback(bookingId, 'Reviewed')).ok).toBe(false)
    expect(submit).not.toHaveBeenCalled()
  })

  it('preserves the explicit still-held outcome rather than reporting confirmation', async () => {
    submit.mockResolvedValueOnce({ data: { outcome: 'payment_exception', reason: 'capacity_exhausted' }, error: null })
    expect(await reconcileHeldBookingCallback(bookingId, 'Reviewed')).toEqual({ ok: true, outcome: 'payment_exception' })
  })

  it('does not expose provider or database diagnostics', async () => {
    retrieve.mockRejectedValueOnce(new Error('private provider payload'))
    expect(JSON.stringify(await reconcileHeldBookingCallback(bookingId, 'Reviewed'))).not.toContain('private provider')
    expect(submit).not.toHaveBeenCalled()
    submit.mockResolvedValueOnce({ error: { message: 'private database payload' } })
    const result = await reconcileHeldBookingCallback(bookingId, 'Reviewed')
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).not.toContain('private database')
  })
})
