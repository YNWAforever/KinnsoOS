import { describe, expect, it } from 'vitest'
import { bookingAllowsRefund, exceptionAllowsRefund } from '@/lib/bookings/refund-eligibility'

const exception = {
  status: 'open', bookingStatus: 'pending_payment', reason: 'capacity_exhausted',
  amountMinor: 120000, currency: 'HKD',
}
const booking = {
  bookingStatus: 'confirmed', paymentIntentId: 'pi_verified', refundId: null,
}

describe('Ops refund entry points', () => {
  it.each(['capacity_exhausted', 'availability_unavailable', 'payment_amount_mismatch', 'reservation_expired'])(
    'offers an exception refund for verified %s terms', reason => {
      expect(exceptionAllowsRefund({ ...exception, reason })).toBe(true)
    })

  it.each([
    { reason: 'payment_details_missing' },
    { reason: 'payment_intent_conflict' },
    { status: 'resolved' },
    { bookingStatus: 'confirmed' },
    { amountMinor: null }, { amountMinor: 0 }, { currency: null },
  ])('does not offer an unverified or unrelated exception refund: %j', patch => {
    expect(exceptionAllowsRefund({ ...exception, ...patch })).toBe(false)
  })

  it.each(['confirmed', 'completed'])('offers a refund for a %s booking without one', status => {
    expect(bookingAllowsRefund({ ...booking, bookingStatus: status })).toBe(true)
  })

  it.each([
    { bookingStatus: 'pending_payment' }, { bookingStatus: 'refunded' },
    { paymentIntentId: null }, { refundId: 're_existing' },
  ])('does not offer a duplicate or unverified booking refund: %j', patch => {
    expect(bookingAllowsRefund({ ...booking, ...patch })).toBe(false)
  })
})
