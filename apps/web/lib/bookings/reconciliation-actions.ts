'use server'

import { formError, type ActionResult } from '@/lib/admin/result'
import { getStripeClient } from '@/lib/stripe/client'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Outcome = 'confirmed' | 'payment_exception' | 'no_longer_held'

export async function reconcileHeldBookingCallback(
  bookingId: string,
  rawReason: string,
): Promise<ActionResult<{ outcome: Outcome }>> {
  const reason = typeof rawReason === 'string' ? rawReason.trim() : ''
  if (typeof bookingId !== 'string' || !uuid.test(bookingId) || !reason || [...reason].length > 500) {
    return formError('A valid booking and reason (1–500 characters) are required.')
  }

  try {
    const supabase = await createSupabaseServerClient()
    const { data: claims, error: claimsError } = await supabase.auth.getClaims()
    const sessionId = claims?.claims.session_id
    if (claimsError || typeof sessionId !== 'string' || !uuid.test(sessionId)) {
      return formError('Sign in as an Ops admin to reconcile this payment.')
    }

    const { data: hold, error: holdError } = await supabase
      .rpc('get_held_booking_callback_reference', { p_booking_id: bookingId })
      .maybeSingle()
    if (holdError) {
      return formError(holdError.code === '42501'
        ? 'Ops admin access is required.'
        : 'Could not read the held payment. Try again.')
    }
    if (!hold) return { ok: true, outcome: 'no_longer_held' }

    const session = await getStripeClient().checkout.sessions.retrieve(
      hold.checkout_id, {}, { timeout: 10_000, maxNetworkRetries: 0 },
    )
    const intentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id
    const amountTotal = session.amount_total
    const currency = session.currency
    if (session.id !== hold.checkout_id || session.mode !== 'payment' || session.status !== 'complete' ||
        session.payment_status !== 'paid' || intentId !== hold.payment_intent_id ||
        typeof amountTotal !== 'number' || !Number.isSafeInteger(amountTotal) || amountTotal <= 0 ||
        !currency || !/^[a-z]{3}$/i.test(currency)) {
      return formError('Stripe did not verify the stored payment. The booking remains held.')
    }

    const { data, error } = await createSupabaseServiceClient().rpc('reconcile_held_booking_callback', {
      p_booking_id: bookingId,
      p_ops_session_id: sessionId,
      p_checkout_id: session.id,
      p_payment_intent_id: intentId,
      p_amount_total: amountTotal,
      p_currency: currency,
      p_reason: reason,
    })
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
      return formError('Could not record reconciliation. Refresh the queue before retrying.')
    }
    if (data.outcome !== 'confirmed' && data.outcome !== 'payment_exception' && data.outcome !== 'no_longer_held') {
      return formError('Could not record reconciliation. Refresh the queue before retrying.')
    }
    return { ok: true, outcome: data.outcome }
  } catch {
    return formError('Could not verify the payment or record reconciliation. Refresh the queue before retrying.')
  }
}
