'use server'

import { revalidatePath } from 'next/cache'
import { getStripeClient } from '@/lib/stripe/client'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formError, type ActionResult } from '@/lib/admin/result'
import { isLocale } from '@/lib/i18n/config'
import { z } from 'zod'

/** Maps the booking RPCs' raised error codes to friendly, surfaceable messages. */
const FRIENDLY: Record<string, string> = {
  bad_transition: 'This booking is not confirmed yet, so it can’t be marked complete.',
  settlement_not_found: 'This booking has no settlement record yet. Please contact engineering.',
  not_found: 'Booking not found.',
  forbidden: 'You don’t have access to this booking.',
  reason_required: 'A reason is required.',
  reason_too_long: 'The reason is too long (500 characters max).',
  refund_id_required: 'A Stripe refund id is required.',
  refund_already_open: 'This refund is awaiting reconciliation. Check the Ops alert before retrying.',
  refund_payment_unverified: 'This booking has no verified Stripe payment to refund.',
  refund_capacity_mismatch: 'Check the booked seats against the booking ledger before refunding.',
  refund_reference_conflict: 'This refund id conflicts with the recorded refund.',
  booking_not_found: 'Booking not found.',
  booking_not_refundable: 'This booking is not refundable.',
}

/** Find the first known error code mentioned in the RPC error message. */
function mapRpcError(error: unknown): string {
  const message = (error as { message?: string } | null)?.message ?? ''
  for (const [code, friendly] of Object.entries(FRIENDLY)) {
    if (message.includes(code)) return friendly
  }
  return 'Something went wrong. Please try again.'
}

/**
 * Marks a confirmed booking as completed. `mark_booking_completed` is
 * SECURITY DEFINER and itself enforces that the caller owns the experience's
 * merchant profile — this action does not duplicate that check.
 */
export async function markBookingCompletedAction(
  bookingId: string,
): Promise<ActionResult<{ id: string }>> {
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.rpc('mark_booking_completed', { p_booking_id: bookingId })
  if (error) return formError(mapRpcError(error))
  return { ok: true, id: bookingId }
}

const MAX_REASON_LENGTH = 500
const attemptSchema = z.object({
  attemptId: z.string().uuid(),
  paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9_-]{1,252}$/),
  amountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: z.string().regex(/^[A-Z]{3}$/),
})
type RefundIssue = 'provider_failed' | 'provider_unknown' | 'provider_pending' | 'ledger_unrecorded'

export async function adminCancelAndRefundBookingAction(input: {
  bookingId: string
  reason: string
}): Promise<ActionResult<{ id: string; stripeRefundId: string }>> {
  const reason = typeof input?.reason === 'string' ? input.reason.trim() : ''
  if (!reason) return formError(FRIENDLY.reason_required)
  if (reason.length > MAX_REASON_LENGTH) return formError(FRIENDLY.reason_too_long)
  if (!z.string().uuid().safeParse(input.bookingId).success) return formError(FRIENDLY.not_found)

  const supabase = await createSupabaseServerClient().catch(() => null)
  if (!supabase) return formError('Something went wrong. Please try again.')
  let attempt: z.infer<typeof attemptSchema>
  try {
    const { data, error } = await supabase.rpc('begin_booking_refund_attempt', {
      p_booking_id: input.bookingId, p_reason: reason,
    })
    if (error) return formError(mapRpcError(error))
    const parsed = attemptSchema.safeParse(data)
    if (!parsed.success) return formError('Could not verify the refund attempt. Check the Ops alert before retrying.')
    attempt = parsed.data
  } catch {
    return formError('Could not verify the refund attempt. Check the Ops alert before retrying.')
  }

  const report = async (issue: RefundIssue) => {
    try {
      const { error } = await supabase.rpc('record_booking_refund_issue', {
        p_attempt_id: attempt.attemptId, p_state: issue,
      })
      if (!error) return
    } catch {}
    console.error('[booking:refund] issue write unavailable', { issue })
  }

  let refund
  try {
    refund = await getStripeClient().refunds.create(
      { payment_intent: attempt.paymentIntentId, amount: attempt.amountMinor },
      { idempotencyKey: `booking-refund-${input.bookingId}`, timeout: 10_000, maxNetworkRetries: 0 },
    )
  } catch {
    await report('provider_unknown')
    return formError('Stripe did not confirm the refund outcome. Check the original payment before retrying.')
  }

  if (refund?.status !== 'succeeded' || !/^re_[A-Za-z0-9_-]{1,252}$/.test(refund.id)) {
    const issue = refund?.status === 'failed' || refund?.status === 'canceled' ? 'provider_failed'
      : refund?.status === 'pending' || refund?.status === 'requires_action' ? 'provider_pending' : 'provider_unknown'
    await report(issue)
    return formError(issue === 'provider_failed' ? 'Stripe reported a failed refund. Review the Ops alert.'
      : 'This refund is not confirmed. Reconcile the original payment before retrying.')
  }

  const refundedIntent = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id
  if (refundedIntent !== attempt.paymentIntentId || refund.amount !== attempt.amountMinor
    || typeof refund.currency !== 'string' || refund.currency.toUpperCase() !== attempt.currency) {
    await report('ledger_unrecorded')
    return formError(`Stripe refund ${refund.id} did not match the full original payment. Reconcile manually; do not send another refund.`)
  }

  try {
    const { error } = await supabase.rpc('admin_cancel_and_refund_booking', {
      p_booking_id: input.bookingId, p_stripe_refund_id: refund.id, p_reason: reason,
    })
    if (!error) return { ok: true, id: input.bookingId, stripeRefundId: refund.id }
  } catch {}
  await report('ledger_unrecorded')
  return formError(`Stripe refund ${refund.id} succeeded, but the booking update could not be confirmed. Reconcile manually; do not send another refund.`)
}

const verificationTermsSchema = z.object({
  paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9_-]{1,252}$/),
  amountMinor: z.number().int().positive().safe(),
  currency: z.string().regex(/^[A-Z]{3}$/),
})

/** Record a refund Stripe already completed. Never creates or retries a refund. */
export async function reconcileVerifiedStripeRefund(
  locale: string, bookingId: string, form: FormData,
): Promise<ActionResult<{ id: string; stripeRefundId: string }>> {
  if (!isLocale(locale) || !(form instanceof FormData) || !z.string().uuid().safeParse(bookingId).success) {
    return formError('Invalid refund reconciliation details.')
  }
  const input = z.object({
    refundId: z.string().trim().regex(/^re_[A-Za-z0-9_-]{1,252}$/),
    reason: z.string().trim().min(1).max(500),
  }).safeParse({ refundId: form.get('refundId'), reason: form.get('reason') })
  if (!input.success) return formError('Enter the Stripe refund id and reconciliation reason.')

  const supabase = await createSupabaseServerClient().catch(() => null)
  if (!supabase) return formError('Something went wrong. Please try again.')
  let terms: z.infer<typeof verificationTermsSchema>
  try {
    const { data, error } = await supabase.rpc('get_booking_refund_verification_terms', { p_booking_id: bookingId })
    if (error) return formError(mapRpcError(error))
    const parsed = verificationTermsSchema.safeParse(data)
    if (!parsed.success) return formError('Could not verify the original payment terms. Refresh before retrying.')
    terms = parsed.data
  } catch {
    return formError('Could not verify the original payment terms. Refresh before retrying.')
  }

  let refund
  try {
    refund = await getStripeClient().refunds.retrieve(input.data.refundId, {}, {
      timeout: 10_000, maxNetworkRetries: 0,
    })
  } catch {
    return formError('Stripe did not return that refund. Nothing was recorded; check the provider before retrying.')
  }
  const refundedIntent = typeof refund?.payment_intent === 'string' ? refund.payment_intent : refund?.payment_intent?.id
  if (refund?.id !== input.data.refundId || refund.status !== 'succeeded') {
    return formError('Stripe has not confirmed this refund as succeeded. Nothing was recorded; reconcile it before retrying.')
  }
  if (refundedIntent !== terms.paymentIntentId || refund.amount !== terms.amountMinor
    || typeof refund.currency !== 'string' || refund.currency.toUpperCase() !== terms.currency) {
    return formError('This refund does not match the original payment intent, full amount and currency. Nothing was recorded.')
  }

  try {
    const { error } = await supabase.rpc('admin_cancel_and_refund_booking', {
      p_booking_id: bookingId, p_stripe_refund_id: refund.id, p_reason: input.data.reason,
    })
    if (error) return formError(mapRpcError(error))
    revalidatePath(`/${locale}/admin/bookings/alerts`)
    revalidatePath(`/${locale}/admin/bookings/reconciliation`)
    return { ok: true, id: bookingId, stripeRefundId: refund.id }
  } catch {
    return formError('Stripe verified the refund, but recording it could not be confirmed. Refresh; do not send another refund.')
  }
}
