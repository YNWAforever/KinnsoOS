import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@kinnso/db'
import { z } from 'zod'

export const payoutLegs = ['merchant', 'creator', 'platform'] as const
export const payoutOutcomes = ['failed', 'paid', 'recovered'] as const
export const payoutReference = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/
export const bookingIdSchema = z.string().uuid()

const minor = z.string().regex(/^\d+$/)
const reportSchema = z.object({
  canRecord: z.boolean(),
  nextAfter: bookingIdSchema.nullable(),
  rows: z.array(z.object({
    bookingId: bookingIdSchema,
    bookingStatus: z.string(),
    settlementId: bookingIdSchema.nullable(),
    settlementStatus: z.string().nullable(),
    updatedAt: z.string(),
    currency: z.string(),
    grossMinor: minor.nullable(),
    checkoutId: z.string().nullable(),
    paymentIntentId: z.string().nullable(),
    refundId: z.string().nullable(),
    issues: z.array(z.string()),
    legs: z.array(z.object({
      kind: z.enum(payoutLegs),
      amountMinor: minor.nullable(),
      recordedStatus: z.string().nullable(),
      state: z.enum([
        'not_due', 'recovered', 'recovery_required', 'void', 'legacy_paid', 'paid',
        'review_required', 'awaiting_completion', 'retry_required', 'pending',
      ]),
      attempts: z.number().int().nonnegative(),
      lastOutcome: z.enum(payoutOutcomes).nullable(),
      lastReference: z.string().nullable(),
      paidReference: z.string().nullable(),
      recoveryReference: z.string().nullable(),
    })),
  })).max(50),
})

export type PayoutReconciliation = z.infer<typeof reportSchema>
export type ReconciliationRow = PayoutReconciliation['rows'][number]
export type ReconciliationLeg = ReconciliationRow['legs'][number]
export type PayoutOutcome = (typeof payoutOutcomes)[number]

const filterSchema = z.object({ after: bookingIdSchema.optional(), booking: bookingIdSchema.optional() })
export type ReconciliationFilters = z.infer<typeof filterSchema>

export function parseReconciliationFilters(query: Record<string, unknown>) {
  return filterSchema.safeParse({ after: query.after, booking: query.booking })
}

export function reconciliationSearch(filters: ReconciliationFilters) {
  const params = new URLSearchParams()
  if (filters.booking) params.set('booking', filters.booking)
  if (filters.after) params.set('after', filters.after)
  const query = params.toString()
  return query ? `?${query}` : ''
}

export async function listPayoutReconciliation(
  supabase: SupabaseClient<Database>,
  filters: ReconciliationFilters,
): Promise<PayoutReconciliation> {
  const { data, error } = await supabase.rpc('list_booking_payout_reconciliation', {
    p_after: filters.after ?? null,
    p_booking_id: filters.booking ?? null,
  })
  if (error) throw error
  return reportSchema.parse(data)
}

function csvCell(value: string | number | null) {
  const text = value === null ? '' : String(value)
  const safe = /^\s*[=+\-@]|^[\t\r\n]/u.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

export function payoutReconciliationCsv(report: PayoutReconciliation) {
  const header = [
    'booking_id', 'booking_status', 'settlement_id', 'settlement_status', 'updated_at',
    'checkout_id', 'payment_intent_id', 'refund_id', 'currency', 'booking_gross_minor', 'issues',
    'leg', 'leg_minor', 'leg_recorded_status', 'leg_state', 'receipt_count', 'last_outcome', 'last_reference',
    'paid_reference', 'recovery_reference',
  ]
  const lines = [header.map(csvCell).join(',')]
  for (const row of report.rows) {
    for (const leg of row.legs.length ? row.legs : [null]) {
      lines.push([
        row.bookingId, row.bookingStatus, row.settlementId, row.settlementStatus, row.updatedAt,
        row.checkoutId, row.paymentIntentId, row.refundId, row.currency, row.grossMinor, row.issues.join(';'),
        leg?.kind ?? null, leg?.amountMinor ?? null, leg?.recordedStatus ?? null, leg?.state ?? null,
        leg?.attempts ?? null, leg?.lastOutcome ?? null, leg?.lastReference ?? null,
        leg?.paidReference ?? null, leg?.recoveryReference ?? null,
      ].map(csvCell).join(','))
    }
  }
  return lines.join('\r\n') + '\r\n'
}
