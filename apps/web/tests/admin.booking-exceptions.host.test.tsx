// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PaymentExceptionsPage from '@/app/[locale]/admin/bookings/exceptions/page'
import { ReconcileBookingCallbackForm } from '@/components/kinnso/admin/bookings/ReconcileBookingCallbackForm'

const { list, loadRank, requireOps, reconcile, refund, refresh } = vi.hoisted(() => ({
  list: vi.fn(), loadRank: vi.fn(), requireOps: vi.fn(), reconcile: vi.fn(), refund: vi.fn(), refresh: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: loadRank }) }))
vi.mock('@/lib/admin/guard', () => ({ requireOpsPage: requireOps }))
vi.mock('@/lib/bookings/payment-exception-queue', () => ({ listOpsPaymentExceptions: list }))
vi.mock('@/lib/bookings/reconciliation-actions', () => ({ reconcileHeldBookingCallback: reconcile }))
vi.mock('@/lib/bookings/actions', () => ({ adminCancelAndRefundBookingAction: refund }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }), notFound: () => { throw new Error('NOT_FOUND') } }))

const held = {
  bookingId: 'booking-held', bookingStatus: 'pending_payment', checkoutId: 'cs_fixture',
  title: 'Harbour Walk', reason: 'payment_details_missing', status: 'open', amountMinor: null,
  currency: null, createdAt: '2026-12-24T00:00:00Z', resolvedAt: null,
}
const page = (status?: string, number?: string) => PaymentExceptionsPage({
  params: Promise.resolve({ locale: 'en' }),
  searchParams: Promise.resolve({ status, page: number }),
})

beforeEach(() => {
  vi.resetAllMocks()
  requireOps.mockResolvedValue({ user: { id: 'ops-user' } })
  list.mockResolvedValue({ rows: [held], hasMore: false })
  loadRank.mockResolvedValue({ data: true, error: null })
})
afterEach(cleanup)

describe('Ops payment exception queue', () => {
  it('requires Ops access before reading exception rows', async () => {
    requireOps.mockRejectedValueOnce(new Error('NOT_FOUND'))
    await expect(page()).rejects.toThrow('NOT_FOUND')
    expect(list).not.toHaveBeenCalled()
  })

  it('paginates the chosen status with bounded server-side input', async () => {
    list.mockResolvedValueOnce({ rows: [], hasMore: true })
    render(await page('resolved', '2'))
    expect(list).toHaveBeenCalledWith(expect.anything(), { status: 'resolved', page: 2 })
    expect(screen.getByRole('link', { name: 'Resolved' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Previous page' })).toHaveAttribute('href', expect.stringContaining('status=resolved&page=1'))
    expect(screen.getByRole('link', { name: 'Next page' })).toHaveAttribute('href', expect.stringContaining('status=resolved&page=3'))
  })

  it('does not show payment verification to a non-admin or on a refund-eligible exception', async () => {
    loadRank.mockResolvedValueOnce({ data: false, error: null })
    render(await page())
    expect(screen.getByText('An Ops admin can verify this payment.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Verify Stripe payment' })).not.toBeInTheDocument()
    cleanup()
    list.mockResolvedValueOnce({ rows: [{ ...held, reason: 'capacity_exhausted', amountMinor: 120000, currency: 'hkd' }], hasMore: false })
    render(await page())
    expect(screen.getByText('Capacity exhausted')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Verify Stripe payment' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refund this payment' })).toBeInTheDocument()
  })

  it('refunds only with the booking id and an operator reason', async () => {
    refund.mockResolvedValueOnce({ ok: true, id: held.bookingId, stripeRefundId: 're_fixture' })
    list.mockResolvedValueOnce({ rows: [{ ...held, reason: 'reservation_expired', amountMinor: 120000, currency: 'hkd' }], hasMore: false })
    render(await page())
    fireEvent.change(screen.getByLabelText('Reason for refund'), { target: { value: 'Hold expired before delivery' } })
    fireEvent.click(screen.getByRole('button', { name: 'Refund this payment' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Refund recorded'))
    expect(refund).toHaveBeenCalledExactlyOnceWith({
      bookingId: held.bookingId, reason: 'Hold expired before delivery',
    })
  })

  it('submits only a booking ID and reason, then distinguishes confirmation from a remaining exception', async () => {
    reconcile.mockResolvedValueOnce({ ok: true, outcome: 'payment_exception' })
    render(<ReconcileBookingCallbackForm bookingId={held.bookingId} locale="en" />)
    fireEvent.change(screen.getByLabelText('Reason for reconciliation'), { target: { value: 'Reviewed delayed callback' } })
    fireEvent.click(screen.getByRole('button', { name: 'Verify Stripe payment' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('booking is still held'))
    expect(reconcile).toHaveBeenCalledExactlyOnceWith(held.bookingId, 'Reviewed delayed callback')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh queue' }))
    expect(refresh).toHaveBeenCalledOnce()
  })
})
