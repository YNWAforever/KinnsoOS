import { beforeEach, describe, expect, it, vi } from 'vitest'

const { rpcMock, createServerClientMock, stripeRefundsCreateMock, stripeRefundsRetrieveMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(), createServerClientMock: vi.fn(), stripeRefundsCreateMock: vi.fn(), stripeRefundsRetrieveMock: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: createServerClientMock }))
vi.mock('@/lib/stripe/client', () => ({ getStripeClient: () => ({
  refunds: { create: stripeRefundsCreateMock, retrieve: stripeRefundsRetrieveMock },
}) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { adminCancelAndRefundBookingAction, markBookingCompletedAction, reconcileVerifiedStripeRefund } from '@/lib/bookings/actions'

const bookingId = '041aa10c-d8ec-45dd-ad4c-55edd60b1aa4'
const attemptId = 'de9a928d-d8c1-47b0-89bb-f6cd8f139ab1'
const paymentIntentId = 'pi_from_payment_exception'
const refundId = 're_fixture'
const input = { bookingId, reason: '  Verified cancellation  ' }
const attempt = { data: { attemptId, paymentIntentId, amountMinor: 120000, currency: 'HKD' }, error: null }
const receipt = { id: refundId, status: 'succeeded', payment_intent: paymentIntentId, amount: 120000, currency: 'hkd' }
const report = (state: string) => expect(rpcMock).toHaveBeenCalledWith('record_booking_refund_issue', {
  p_attempt_id: attemptId, p_state: state,
})

beforeEach(() => {
  vi.resetAllMocks()
  createServerClientMock.mockResolvedValue({ rpc: rpcMock })
  rpcMock.mockImplementation(async (name: string) => name === 'begin_booking_refund_attempt' ? attempt : { data: true, error: null })
  stripeRefundsCreateMock.mockResolvedValue(receipt)
  stripeRefundsRetrieveMock.mockResolvedValue(receipt)
})

describe('reconcileVerifiedStripeRefund', () => {
  const terms = { paymentIntentId, amountMinor: 120000, currency: 'HKD' }
  const form = (values: Record<string, string> = { refundId, reason: 'Provider receipt checked' }) => {
    const result = new FormData()
    for (const [key, value] of Object.entries(values)) result.set(key, value)
    return result
  }
  const mockTerms = () => rpcMock.mockImplementation(async (name: string) => name === 'get_booking_refund_verification_terms'
    ? { data: terms, error: null } : { data: null, error: null })

  it('verifies the existing Stripe refund and records it without sending another refund', async () => {
    mockTerms()
    expect(await reconcileVerifiedStripeRefund('en', bookingId, form())).toEqual({
      ok: true, id: bookingId, stripeRefundId: refundId,
    })
    expect(rpcMock.mock.calls).toEqual([
      ['get_booking_refund_verification_terms', { p_booking_id: bookingId }],
      ['admin_cancel_and_refund_booking', { p_booking_id: bookingId, p_stripe_refund_id: refundId, p_reason: 'Provider receipt checked' }],
    ])
    expect(stripeRefundsRetrieveMock).toHaveBeenCalledExactlyOnceWith(refundId, {}, { timeout: 10_000, maxNetworkRetries: 0 })
    expect(stripeRefundsCreateMock).not.toHaveBeenCalled()
  })

  it.each([
    ['pending', { status: 'pending' }], ['different id', { id: 're_other' }],
    ['different intent', { payment_intent: 'pi_other' }], ['partial amount', { amount: 60000 }],
    ['different currency', { currency: 'usd' }], ['missing currency', { currency: null }],
  ])('records nothing when Stripe reports %s', async (_label, mismatch) => {
    mockTerms()
    stripeRefundsRetrieveMock.mockResolvedValueOnce({ ...receipt, ...mismatch })
    const result = await reconcileVerifiedStripeRefund('en', bookingId, form())
    expect(result.ok).toBe(false)
    expect(rpcMock).not.toHaveBeenCalledWith('admin_cancel_and_refund_booking', expect.anything())
  })

  it('records nothing when provider verification or refund terms are unavailable', async () => {
    mockTerms()
    stripeRefundsRetrieveMock.mockRejectedValueOnce(new Error('private provider details'))
    const failed = await reconcileVerifiedStripeRefund('en', bookingId, form())
    expect(failed.ok).toBe(false)
    expect(JSON.stringify(failed)).not.toContain('private provider')
    rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'forbidden' } })
    expect((await reconcileVerifiedStripeRefund('en', bookingId, form())).ok).toBe(false)
    expect(stripeRefundsRetrieveMock).toHaveBeenCalledTimes(1)
    expect(rpcMock).not.toHaveBeenCalledWith('admin_cancel_and_refund_booking', expect.anything())
  })

  it('rejects malformed IDs before calling Stripe or the database', async () => {
    expect((await reconcileVerifiedStripeRefund('en', 'bad', form())).ok).toBe(false)
    expect((await reconcileVerifiedStripeRefund('en', bookingId, form({ refundId: 'cs_not_refund', reason: 'x' }))).ok).toBe(false)
    expect((await reconcileVerifiedStripeRefund('xx', bookingId, form())).ok).toBe(false)
    expect(createServerClientMock).not.toHaveBeenCalled()
    expect(stripeRefundsRetrieveMock).not.toHaveBeenCalled()
  })
})

describe('markBookingCompletedAction', () => {
  it.each([
    ['bad_transition', /not confirmed yet/i], ['not_found', /not found/i],
    ['forbidden', /don.t have access/i], ['unknown', /something went wrong/i],
  ])('maps the error %s', async (message, expected) => {
    rpcMock.mockResolvedValueOnce({ error: { message } })
    const result = await markBookingCompletedAction(bookingId)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.form?.[0]).toMatch(expected)
  })

  it('completes only the requested booking', async () => {
    expect(await markBookingCompletedAction(bookingId)).toEqual({ ok: true, id: bookingId })
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith('mark_booking_completed', { p_booking_id: bookingId })
  })
})

describe('adminCancelAndRefundBookingAction', () => {
  it.each([
    { bookingId: 'invalid', reason: 'Verified' },
    { bookingId, reason: '   ' },
    { bookingId, reason: 'a'.repeat(501) },
  ])('refuses missing or invalid input without starting a refund', async invalid => {
    expect((await adminCancelAndRefundBookingAction(invalid)).ok).toBe(false)
    expect(rpcMock).not.toHaveBeenCalled()
    expect(stripeRefundsCreateMock).not.toHaveBeenCalled()
  })

  it.each(['forbidden', 'booking_not_found', 'booking_not_refundable', 'refund_payment_unverified', 'settlement_not_found', 'refund_already_open'])(
    'does not call Stripe when the database preflight refuses %s', async message => {
      rpcMock.mockResolvedValueOnce({ data: null, error: { message } })
      expect((await adminCancelAndRefundBookingAction(input)).ok).toBe(false)
      expect(rpcMock).toHaveBeenCalledTimes(1)
      expect(stripeRefundsCreateMock).not.toHaveBeenCalled()
    },
  )

  it('does not call Stripe without acknowledgement of its durable attempt', async () => {
    rpcMock.mockRejectedValueOnce(new Error('database disconnected'))
    expect((await adminCancelAndRefundBookingAction(input)).ok).toBe(false)
    rpcMock.mockResolvedValueOnce({ data: { attemptId, paymentIntentId: 'invalid' }, error: null })
    expect((await adminCancelAndRefundBookingAction(input)).ok).toBe(false)
    expect(stripeRefundsCreateMock).not.toHaveBeenCalled()
  })

  it('uses only the PaymentIntent returned by the database and records a succeeded refund', async () => {
    expect(await adminCancelAndRefundBookingAction({ ...input, paymentIntentId: 'pi_client_untrusted' } as typeof input))
      .toEqual({ ok: true, id: bookingId, stripeRefundId: refundId })
    expect(rpcMock).toHaveBeenNthCalledWith(1, 'begin_booking_refund_attempt', {
      p_booking_id: bookingId, p_reason: 'Verified cancellation',
    })
    expect(stripeRefundsCreateMock).toHaveBeenCalledExactlyOnceWith({ payment_intent: paymentIntentId, amount: 120000 }, {
      idempotencyKey: `booking-refund-${bookingId}`, timeout: 10_000, maxNetworkRetries: 0,
    })
    expect(rpcMock.mock.invocationCallOrder[0]).toBeLessThan(stripeRefundsCreateMock.mock.invocationCallOrder[0])
    expect(rpcMock).toHaveBeenNthCalledWith(2, 'admin_cancel_and_refund_booking', {
      p_booking_id: bookingId, p_stripe_refund_id: refundId, p_reason: 'Verified cancellation',
    })
    expect(rpcMock).not.toHaveBeenCalledWith('record_booking_refund_issue', expect.anything())
  })

  it.each([
    { amount: 60000 }, { amount: 120001 }, { amount: undefined },
    { currency: 'usd' }, { currency: null }, { payment_intent: 'pi_different' }, { payment_intent: null },
  ])('never releases seats for an unmatched successful receipt: %j', async mismatch => {
    stripeRefundsCreateMock.mockResolvedValueOnce({ ...receipt, ...mismatch })
    const result = await adminCancelAndRefundBookingAction(input)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.form?.[0]).toMatch(/do not send another refund/i)
    report('ledger_unrecorded')
    expect(rpcMock).not.toHaveBeenCalledWith('admin_cancel_and_refund_booking', expect.anything())
  })

  it('accepts matching expanded PaymentIntent evidence and zero-decimal amounts', async () => {
    rpcMock.mockResolvedValueOnce({ data: { ...attempt.data, amountMinor: 1200, currency: 'JPY' }, error: null })
    stripeRefundsCreateMock.mockResolvedValueOnce({ ...receipt, payment_intent: { id: paymentIntentId }, amount: 1200, currency: 'jpy' })
    expect((await adminCancelAndRefundBookingAction(input)).ok).toBe(true)
    expect(stripeRefundsCreateMock).toHaveBeenCalledWith({ payment_intent: paymentIntentId, amount: 1200 }, expect.anything())
  })

  it('does not issue a refund without the full amount and currency from the database', async () => {
    rpcMock.mockResolvedValueOnce({ data: { attemptId, paymentIntentId }, error: null })
    expect((await adminCancelAndRefundBookingAction(input)).ok).toBe(false)
    expect(stripeRefundsCreateMock).not.toHaveBeenCalled()
  })

  it.each([
    ['failed', 'provider_failed'], ['canceled', 'provider_failed'],
    ['pending', 'provider_pending'], ['requires_action', 'provider_pending'], [null, 'provider_unknown'],
  ])('records %s as %s without marking the booking refunded', async (status, state) => {
    stripeRefundsCreateMock.mockResolvedValueOnce({ id: refundId, status })
    expect((await adminCancelAndRefundBookingAction(input)).ok).toBe(false)
    report(state)
    expect(rpcMock).not.toHaveBeenCalledWith('admin_cancel_and_refund_booking', expect.anything())
  })

  it('classifies provider timeouts as unknown rather than failed', async () => {
    stripeRefundsCreateMock.mockRejectedValueOnce(new Error('private provider data'))
    const result = await adminCancelAndRefundBookingAction(input)
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).not.toContain('private provider')
    report('provider_unknown')
  })

  it('classifies a missing refund reference as unknown even if the status is succeeded', async () => {
    stripeRefundsCreateMock.mockResolvedValueOnce({ status: 'succeeded' })
    expect((await adminCancelAndRefundBookingAction(input)).ok).toBe(false)
    report('provider_unknown')
    expect(rpcMock).not.toHaveBeenCalledWith('admin_cancel_and_refund_booking', expect.anything())
  })

  it.each([false, true])('keeps a successful refund requiring review when the booking acknowledgement is lost (%s)', async throws => {
    rpcMock.mockResolvedValueOnce(attempt)
    if (throws) rpcMock.mockRejectedValueOnce(new Error('internal'))
    else rpcMock.mockResolvedValueOnce({ error: { message: 'internal' } })
    const result = await adminCancelAndRefundBookingAction(input)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.form?.[0]).toMatch(/re_fixture.+do not send another refund/i)
    report('ledger_unrecorded')
  })
})
