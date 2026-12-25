import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@kinnso/db'
import { z } from 'zod'

const count = z.number().int().safe().nonnegative()
const queueSchema = z.object({
  canClose: z.boolean(),
  snapshot: z.object({
    agingPaymentExceptions: count,
    refundIssues: count,
    overdueBookingPayouts: count,
    overduePayoutBatches: count,
  }),
  items: z.array(z.object({
    id: z.string().uuid(),
    bookingId: z.string().uuid().nullable(),
    bookingStatus: z.string().nullable(),
    kind: z.enum(['payment_exception', 'refund_issue', 'booking_payout', 'payout_batch']),
    state: z.string(),
    dueAt: z.string().datetime({ offset: true }),
    canClose: z.boolean(),
  })).max(100),
})

export type CommerceAttention = z.infer<typeof queueSchema>

export async function getCommerceAttention(supabase: SupabaseClient<Database>): Promise<CommerceAttention> {
  const { data, error } = await supabase.rpc('list_ops_commerce_attention')
  if (error) throw error
  return queueSchema.parse(data)
}
