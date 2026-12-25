import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@kinnso/db'

export const PAYMENT_EXCEPTION_PAGE_SIZE = 25
export type PaymentExceptionStatus = 'open' | 'resolved'

export async function listOpsPaymentExceptions(
  supabase: SupabaseClient<Database>,
  { status, page }: { status: PaymentExceptionStatus; page: number },
) {
  const start = (page - 1) * PAYMENT_EXCEPTION_PAGE_SIZE
  const ascending = status === 'open'
  const { data, error } = await supabase
    .from('booking_payment_exceptions')
    .select('booking_id, reason, status, amount_total, currency, created_at, resolved_at, bookings(status, stripe_checkout_session_id, experiences(title))')
    .eq('status', status)
    .order('created_at', { ascending })
    .order('booking_id', { ascending })
    .range(start, start + PAYMENT_EXCEPTION_PAGE_SIZE)

  if (error) throw error

  return {
    rows: (data ?? []).slice(0, PAYMENT_EXCEPTION_PAGE_SIZE).map(row => ({
      bookingId: row.booking_id,
      bookingStatus: row.bookings?.status ?? null,
      checkoutId: row.bookings?.stripe_checkout_session_id ?? null,
      title: row.bookings?.experiences?.title ?? null,
      reason: row.reason,
      status: row.status,
      amountMinor: row.amount_total,
      currency: row.currency,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
    })),
    hasMore: (data?.length ?? 0) > PAYMENT_EXCEPTION_PAGE_SIZE,
  }
}

export type OpsPaymentException = Awaited<ReturnType<typeof listOpsPaymentExceptions>>['rows'][number]
