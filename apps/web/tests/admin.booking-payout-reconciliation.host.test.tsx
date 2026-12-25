// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PayoutReconciliation } from '@/lib/bookings/payout-reconciliation'

const { requireOps, list, record, rank } = vi.hoisted(() => ({
  requireOps: vi.fn(), list: vi.fn(), record: vi.fn(), rank: vi.fn(),
}))
vi.mock('@/lib/admin/guard', () => ({ requireOpsPage: requireOps }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: rank }) }))
vi.mock('@/lib/bookings/actions', () => ({ adminCancelAndRefundBookingAction: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), notFound: () => { throw new Error('NOT_FOUND') } }))
vi.mock('@/lib/bookings/payout-reconciliation', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/bookings/payout-reconciliation')>(),
  listPayoutReconciliation: list,
}))
vi.mock('@/lib/bookings/payout-reconciliation-actions', () => ({ recordPayoutReceipt: record }))

import BookingPayoutReconciliationPage from '@/app/[locale]/admin/bookings/reconciliation/page'

const bookingId = '1b0eccfd-a92a-4707-829e-dbc6c99baaa1'
const nextAfter = '367fdbee-3538-4a83-a7cf-79299ec8fd48'
const report: PayoutReconciliation = {
  canRecord: true, nextAfter, rows: [{
    bookingId, bookingStatus: 'completed', settlementId: null, settlementStatus: 'not_started',
    updatedAt: '2026-12-25T01:00:00Z', currency: 'HKD', grossMinor: '120000',
    checkoutId: 'cs_offline', paymentIntentId: 'pi_offline', refundId: null, issues: [],
    legs: [{
      kind: 'creator', amountMinor: '12000', recordedStatus: 'pending', state: 'retry_required',
      attempts: 1, lastOutcome: 'failed', lastReference: 'fps:old', paidReference: null, recoveryReference: null,
    }],
  }],
}
const page = (query = {}) => BookingPayoutReconciliationPage({
  params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve(query),
})

beforeEach(() => {
  vi.resetAllMocks()
  requireOps.mockResolvedValue({ user: { id: 'ops' } })
  list.mockResolvedValue(report)
  rank.mockResolvedValue({ data: true, error: null })
})
afterEach(cleanup)

describe('Ops booking payout reconciliation', () => {
  it('gates access before reading any financial rows', async () => {
    requireOps.mockRejectedValueOnce(new Error('DENIED'))
    await expect(page()).rejects.toThrow('DENIED')
    expect(list).not.toHaveBeenCalled()
  })

  it('uses bounded query links and does not show a mutation form to analysts', async () => {
    list.mockResolvedValueOnce({ ...report, canRecord: false })
    rank.mockResolvedValueOnce({ data: false, error: null })
    render(await page({ booking: bookingId }))
    expect(screen.getByText(/Last attempt failed/)).toBeInTheDocument()
    expect(screen.queryByText('Record receipt')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Refund this payment' })).not.toBeInTheDocument()
    expect(screen.getByText('An Ops admin can refund this payment.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Next page' })).toHaveAttribute('href',
      `/en/admin/bookings/reconciliation?booking=${bookingId}&after=${nextAfter}`)
    expect(screen.getByRole('link', { name: 'Download this page as CSV' })).toHaveAttribute('href',
      `/api/admin/booking-payout-reconciliation?booking=${bookingId}`)
  })

  it('shows a recovery form only when the refund and settlement have no open issues', async () => {
    list.mockResolvedValueOnce({ ...report, rows: [{
      ...report.rows[0], bookingStatus: 'refunded', issues: ['refund_evidence_missing'],
      legs: [{ ...report.rows[0].legs[0], state: 'recovery_required' }],
    }] })
    render(await page())
    expect(screen.getByText('Refund evidence missing')).toBeInTheDocument()
    expect(screen.queryByText('Record receipt')).not.toBeInTheDocument()
  })

  it('submits evidence for only the selected leg and confirms receipt recording', async () => {
    record.mockResolvedValueOnce({ ok: true, receiptId: 'recorded', outcome: 'paid', replayed: false })
    render(await page())
    fireEvent.click(screen.getByText('Record receipt', { selector: 'summary' }))
    const form = screen.getByRole('form', { name: 'Record receipt: Creator commission' })
    const fields = within(form)
    fireEvent.change(fields.getByLabelText('Outcome'), { target: { value: 'paid' } })
    fireEvent.change(fields.getByLabelText('External reference'), { target: { value: 'fps:second' } })
    fireEvent.change(fields.getByLabelText('Amount in minor units'), { target: { value: '12000' } })
    fireEvent.change(fields.getByLabelText('Currency'), { target: { value: 'HKD' } })
    fireEvent.change(fields.getByLabelText('Reason'), { target: { value: 'Finance confirmed' } })
    fireEvent.submit(form)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Receipt recorded.'))
    const [locale, booking, leg, formData] = record.mock.calls[0]
    expect([locale, booking, leg]).toEqual(['en', bookingId, 'creator'])
    expect((formData as FormData).get('reference')).toBe('fps:second')
  })
})
