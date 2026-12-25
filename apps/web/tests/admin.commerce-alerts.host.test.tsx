// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { requireOps, rpc, revalidate } = vi.hoisted(() => ({
  requireOps: vi.fn(), rpc: vi.fn(), revalidate: vi.fn(),
}))
vi.mock('@/lib/admin/guard', () => ({ requireOpsPage: requireOps }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc }) }))
vi.mock('next/cache', () => ({ revalidatePath: revalidate }))

import CommerceAlertsPage from '@/app/[locale]/admin/bookings/alerts/page'
import { closeRefundAlert } from '@/lib/bookings/commerce-attention-actions'

const bookingId = 'ad474df1-75a8-4e95-bbd0-b27ac1a171fe'
const refundId = '08db135b-2b74-4154-8f13-542912caf6a5'
const batchId = '176a92cd-17d3-4afd-b1a5-2099f5dad8a6'
const queue = {
  canClose: true,
  snapshot: { agingPaymentExceptions: 1, refundIssues: 1, overdueBookingPayouts: 0, overduePayoutBatches: 1 },
  items: [
    { id: bookingId, bookingId, bookingStatus: null, kind: 'payment_exception', state: 'capacity_exhausted', dueAt: '2026-12-21T00:00:00+00:00', canClose: false },
    { id: refundId, bookingId, bookingStatus: 'confirmed', kind: 'refund_issue', state: 'provider_failed', dueAt: '2026-12-24T00:00:00+00:00', canClose: true },
    { id: batchId, bookingId: null, bookingStatus: null, kind: 'payout_batch', state: 'pending', dueAt: '2026-12-20T00:00:00+00:00', canClose: false },
  ],
}
const page = () => CommerceAlertsPage({ params: Promise.resolve({ locale: 'en' }) })

beforeEach(() => {
  vi.resetAllMocks()
  requireOps.mockResolvedValue({ user: { id: 'ops' } })
  rpc.mockResolvedValue({ data: queue, error: null })
})
afterEach(cleanup)

describe('Commerce alerts', () => {
  it('checks Ops authorization before reading finance data', async () => {
    requireOps.mockRejectedValueOnce(new Error('DENIED'))
    await expect(page()).rejects.toThrow('DENIED')
    expect(rpc).not.toHaveBeenCalled()
  })

  it('links the private alert subjects and hides closure from analysts', async () => {
    rpc.mockResolvedValueOnce({ data: { ...queue, canClose: false }, error: null })
    render(await page())
    expect(screen.getByRole('heading', { name: 'Refunds needing review (1)' })).toBeInTheDocument()
    expect(screen.getByText('Stripe reported a failed refund')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: batchId })).toHaveAttribute('href', `/en/admin/creators/payouts#batch-${batchId}`)
    expect(screen.getAllByRole('link', { name: bookingId }).map(link => link.getAttribute('href'))).toEqual([
      `/en/admin/bookings/exceptions#exception-${bookingId}`, `/en/admin/bookings/reconciliation?booking=${bookingId}`,
    ])
    expect(screen.queryByText('Close alert')).not.toBeInTheDocument()
    expect(screen.queryByText('Record verified refund')).not.toBeInTheDocument()
  })

  it('does not show zero counts on an unavailable data source', async () => {
    rpc.mockResolvedValueOnce({ data: {}, error: null })
    render(await page())
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load')
    expect(screen.queryByText(/Overdue booking payouts/)).not.toBeInTheDocument()
  })

  it('requires affirmative verification before calling only the close RPC', async () => {
    expect((await closeRefundAlert('en', refundId, new FormData())).ok).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
    render(await page())
    expect(screen.getByText('Record verified refund')).toBeInTheDocument()
    rpc.mockResolvedValueOnce({ data: true, error: null })
    fireEvent.click(screen.getByText('Close alert', { selector: 'summary' }))
    const form = screen.getByRole('form', { name: 'Close alert' })
    fireEvent.click(within(form).getByRole('checkbox'))
    fireEvent.change(within(form).getByLabelText('Verification evidence'), { target: { value: 'Provider statement confirmed no refund' } })
    fireEvent.submit(form)
    await waitFor(() => expect(revalidate).toHaveBeenCalledExactlyOnceWith('/en/admin/bookings/alerts'))
    expect(rpc.mock.calls).toEqual([
      ['list_ops_commerce_attention'],
      ['close_booking_refund_alert', { p_attempt_id: refundId, p_reason: 'Provider statement confirmed no refund' }],
    ])
  })
})
