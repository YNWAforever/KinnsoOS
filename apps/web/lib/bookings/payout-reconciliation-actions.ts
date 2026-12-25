'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { formError, type ActionResult } from '@/lib/admin/result'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { isLocale } from '@/lib/i18n/config'
import { bookingIdSchema, payoutLegs, payoutOutcomes, payoutReference, type PayoutOutcome } from './payout-reconciliation'

const inputSchema = z.object({
  bookingId: bookingIdSchema,
  leg: z.enum(payoutLegs),
  outcome: z.enum(payoutOutcomes),
  reference: z.string().trim().regex(payoutReference),
  amountMinor: z.string().regex(/^[1-9]\d{0,15}$/).transform(Number).pipe(z.number().int().positive().safe()),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform(value => value.toUpperCase()),
  reason: z.string().trim().min(1).max(500),
})
const receiptSchema = z.object({ receiptId: bookingIdSchema, outcome: z.enum(payoutOutcomes), replayed: z.boolean() })
const errors: Record<string, string> = {
  payout_amount_mismatch: 'The amount or currency does not match this settlement leg.',
  payout_reference_conflict: 'This reference is already bound to different evidence.',
  payout_leg_not_due: 'This booking has no payable amount for that leg.',
  payout_not_recordable: 'This leg is not eligible for a new payout result.',
  payout_not_recoverable: 'This leg is not eligible for a recovery receipt.',
  settlement_review_required: 'Resolve the payment or settlement discrepancy before recording a receipt.',
  refund_reconciliation_required: 'Reconcile the open refund attempt before recording a payout.',
}

export async function recordPayoutReceipt(
  locale: string, bookingId: string, leg: string, form: FormData,
): Promise<ActionResult<{ receiptId: string; outcome: PayoutOutcome; replayed: boolean }>> {
  if (!isLocale(locale) || !(form instanceof FormData)) return formError('Invalid payout details.')
  const parsed = inputSchema.safeParse({
    bookingId, leg, outcome: form.get('outcome'), reference: form.get('reference'),
    amountMinor: form.get('amountMinor'), currency: form.get('currency'), reason: form.get('reason'),
  })
  if (!parsed.success) return formError('Enter the external reference, exact amount in minor units, currency, and reason.')
  const input = parsed.data
  try {
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.rpc('record_booking_payout_receipt', {
      p_booking_id: input.bookingId, p_leg: input.leg, p_outcome: input.outcome,
      p_reference: input.reference, p_amount_minor: input.amountMinor, p_currency: input.currency, p_reason: input.reason,
    })
    if (error) return formError(error.code === '42501' || error.message === 'unauthenticated'
      ? 'Active Ops admin access is required.'
      : Object.hasOwn(errors, error.message) ? errors[error.message] : 'Could not record the receipt. Refresh before retrying.')
    const receipt = receiptSchema.safeParse(data)
    if (!receipt.success || receipt.data.outcome !== input.outcome) {
      return formError('Could not confirm the receipt. Refresh before retrying.')
    }
    revalidatePath(`/${locale}/admin/bookings`)
    revalidatePath(`/${locale}/admin/bookings/reconciliation`)
    return { ok: true, ...receipt.data }
  } catch {
    return formError('Could not confirm the receipt. Refresh before retrying.')
  }
}
