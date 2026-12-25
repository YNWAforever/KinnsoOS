const refundableExceptionReasons = new Set([
  'capacity_exhausted',
  'availability_unavailable',
  'payment_amount_mismatch',
  'reservation_expired',
])

export function exceptionAllowsRefund(row: {
  status: string
  bookingStatus: string | null
  reason: string
  amountMinor: number | null
  currency: string | null
}) {
  return row.status === 'open'
    && row.bookingStatus === 'pending_payment'
    && refundableExceptionReasons.has(row.reason)
    && row.amountMinor !== null
    && row.amountMinor > 0
    && Boolean(row.currency)
}

export function bookingAllowsRefund(row: {
  bookingStatus: string
  paymentIntentId: string | null
  refundId: string | null
}) {
  return (row.bookingStatus === 'confirmed' || row.bookingStatus === 'completed')
    && Boolean(row.paymentIntentId)
    && !row.refundId
}
