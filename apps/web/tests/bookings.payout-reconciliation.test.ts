// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { rpc, authorization, revalidate } = vi.hoisted(() => ({
  rpc: vi.fn(),
  authorization: vi.fn(),
  revalidate: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc }) }))
vi.mock('@/lib/auth/authorization-context', () => ({ getAuthorizationContext: authorization }))
vi.mock('next/cache', () => ({ revalidatePath: revalidate }))

import { GET } from '@/app/api/admin/booking-payout-reconciliation/route'
import { payoutReconciliationCsv, type PayoutReconciliation } from '@/lib/bookings/payout-reconciliation'
import { recordPayoutReceipt } from '@/lib/bookings/payout-reconciliation-actions'

const bookingId = '1b0eccfd-a92a-4707-829e-dbc6c99baaa1'
const receiptId = '047fa3b9-fcdf-4a5f-95a9-daffca0b5ca1'
const report: PayoutReconciliation = {
  canRecord: true, nextAfter: null, rows: [{
    bookingId, bookingStatus: 'completed', settlementId: '120aaf59-f9fb-4824-97d2-836c84b967d5',
    settlementStatus: 'not_started', updatedAt: '2026-12-25T14:00:00Z', currency: 'HKD', grossMinor: '120000',
    checkoutId: 'cs_offline', paymentIntentId: 'pi_offline', refundId: null, issues: [],
    legs: [{
      kind: 'creator', amountMinor: '12000', recordedStatus: 'pending', state: 'retry_required', attempts: 1,
      lastOutcome: 'failed', lastReference: 'fps:rejected', paidReference: null, recoveryReference: null,
    }],
  }],
}

const url = 'http://localhost/api/admin/booking-payout-reconciliation'
function payoutForm(changes: Record<string, string | undefined> = {}) {
  const form = new FormData()
  for (const [key, value] of Object.entries({
    outcome: 'paid', reference: ' fps:fixture ', amountMinor: '12000', currency: 'hkd', reason: ' bank confirmed ',
    ...changes,
  })) if (value !== undefined) form.set(key, value)
  return form
}

beforeEach(() => {
  vi.resetAllMocks()
  authorization.mockResolvedValue({ user: { id: 'ops' }, role: 'ops' })
})

describe('booking payout receipt server action', () => {
  it('records evidence through the authenticated RPC and preserves the replay result', async () => {
    rpc.mockResolvedValue({ data: { receiptId, outcome: 'paid', replayed: true }, error: null })
    expect(await recordPayoutReceipt('en', bookingId, 'creator', payoutForm()))
      .toEqual({ ok: true, receiptId, outcome: 'paid', replayed: true })
    expect(rpc).toHaveBeenCalledExactlyOnceWith('record_booking_payout_receipt', {
      p_booking_id: bookingId, p_leg: 'creator', p_outcome: 'paid', p_reference: 'fps:fixture',
      p_amount_minor: 12000, p_currency: 'HKD', p_reason: 'bank confirmed',
    })
    expect(revalidate).toHaveBeenCalledWith('/en/admin/bookings/reconciliation')
  })

  it.each([
    { reference: '=external' }, { outcome: 'send' }, { amountMinor: '12.00' }, { amountMinor: '0' },
    { amountMinor: '9007199254740992' }, { currency: 'HKD,USD' }, { reason: ' ' },
  ])('rejects malformed evidence without a database call (%j)', async changes => {
    expect((await recordPayoutReceipt('en', bookingId, 'creator', payoutForm(changes))).ok).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('requires current Ops authority and fails closed on an unknown acknowledgement', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'forbidden' } })
    expect(await recordPayoutReceipt('en', bookingId, 'merchant', payoutForm()))
      .toEqual({ ok: false, errors: { form: ['Active Ops admin access is required.'] } })
    rpc.mockResolvedValueOnce({ data: { receiptId, outcome: 'failed', replayed: false }, error: null })
    expect((await recordPayoutReceipt('en', bookingId, 'merchant', payoutForm())).ok).toBe(false)
    expect(revalidate).not.toHaveBeenCalled()
  })
})

describe('booking payout CSV', () => {
  it('exports the requested page with an attachment and no cache', async () => {
    rpc.mockResolvedValue({ data: report, error: null })
    const response = await GET(new Request(`${url}?booking=${bookingId}`))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('content-disposition')).toContain('attachment')
    expect(rpc).toHaveBeenCalledExactlyOnceWith('list_booking_payout_reconciliation', { p_after: null, p_booking_id: bookingId })
    const csv = await response.text()
    expect(csv).toContain('"leg_minor"')
    expect(csv).toContain('"creator","12000","pending","retry_required","1","failed","fps:rejected"')
    expect(csv).not.toContain('undefined')
  })

  it('quotes references and neutralizes spreadsheet formulas', () => {
    const csv = payoutReconciliationCsv({
      ...report, rows: [{ ...report.rows[0], checkoutId: '  =untrusted()', refundId: 're_double"quote' }],
    })
    expect(csv).toContain('"\'  =untrusted()"')
    expect(csv).toContain('"re_double""quote"')
    expect(csv.endsWith('\r\n')).toBe(true)
  })

  it('rejects an invalid or duplicated cursor and fails closed on a malformed report', async () => {
    expect((await GET(new Request(`${url}?after=gibberish`))).status).toBe(400)
    expect((await GET(new Request(`${url}?booking=${bookingId}&booking=${bookingId}`))).status).toBe(400)
    expect(rpc).not.toHaveBeenCalled()
    rpc.mockResolvedValue({ data: {}, error: null })
    const response = await GET(new Request(url))
    expect(response.status).toBe(500)
    expect(response.headers.get('content-type')).toContain('application/json')
  })

  it('denies anonymous, merchant and stale Ops access, and distinguishes an authorization outage', async () => {
    authorization.mockResolvedValueOnce({ user: null, role: null })
      .mockResolvedValueOnce({ user: { id: 'merchant' }, role: 'merchant' })
      .mockResolvedValueOnce({ user: { id: 'ops' }, role: 'indeterminate' })
    expect((await GET(new Request(url))).status).toBe(401)
    expect((await GET(new Request(url))).status).toBe(403)
    expect((await GET(new Request(url))).status).toBe(503)
    expect(rpc).not.toHaveBeenCalled()
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'unauthenticated' } })
    expect((await GET(new Request(url))).status).toBe(401)
  })
})
