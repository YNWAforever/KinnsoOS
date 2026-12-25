import { getAuthorizationContext } from '@/lib/auth/authorization-context'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { listPayoutReconciliation, parseReconciliationFilters, payoutReconciliationCsv } from '@/lib/bookings/payout-reconciliation'

const cache = { 'Cache-Control': 'private, no-store' }
const failure = (status: number, error: string) => Response.json({ ok: false, error }, { status, headers: cache })

export async function GET(request: Request) {
  try {
    const supabase = await createSupabaseServerClient()
    const context = await getAuthorizationContext(supabase)
    if (!context.user) return failure(401, 'unauthorized')
    if (context.role === 'indeterminate') return failure(503, 'authorization_unavailable')
    if (context.role !== 'ops') return failure(403, 'forbidden')
    const query = new URL(request.url).searchParams
    if (query.getAll('after').length > 1 || query.getAll('booking').length > 1) return failure(400, 'invalid_filter')
    const filters = parseReconciliationFilters({
      after: query.get('after') ?? undefined, booking: query.get('booking') ?? undefined,
    })
    if (!filters.success) return failure(400, 'invalid_filter')
    const report = await listPayoutReconciliation(supabase, filters.data)
    return new Response(payoutReconciliationCsv(report), {
      headers: {
        ...cache,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="booking-payout-reconciliation.csv"',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    const failureCode = error as { code?: string; message?: string } | null
    if (failureCode?.message === 'unauthenticated') return failure(401, 'unauthorized')
    if (failureCode?.code === '42501') return failure(403, 'forbidden')
    return failure(500, 'reconciliation_unavailable')
  }
}
