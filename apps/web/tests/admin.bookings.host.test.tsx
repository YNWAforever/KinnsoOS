// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AdminBookingsView } from '@/components/kinnso/admin/bookings/AdminBookingsView'
import en from '@/lib/i18n/messages/en'

afterEach(cleanup)

describe('AdminBookingsView', () => {
  it('links a direct booking to reconciliation rather than offering evidence-free mark-paid', () => {
    render(<AdminBookingsView locale="en" t={en.bookingsOps} settlements={[{
      id: 'settlement-direct', bookingId: 'direct-booking', experienceTitle: 'Hidden Waterfall Hike',
      status: 'pending', merchantPayoutStatus: 'pending', merchantPayoutAmount: 900,
      creatorCommissionStatus: null, creatorCommissionAmount: null,
      kinnsoCommissionStatus: 'pending', kinnsoCommissionAmount: 100, currency: 'HKD',
    }]} />)
    expect(screen.getByText(en.bookingsOps.noCreatorLeg)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Booking payout reconciliation: Hidden Waterfall Hike' }))
      .toHaveAttribute('href', '/en/admin/bookings/reconciliation?booking=direct-booking')
    expect(screen.queryByRole('button', { name: /mark all paid/i })).not.toBeInTheDocument()
  })

  it('keeps both financial tools available with no settlements', () => {
    render(<AdminBookingsView locale="en" t={en.bookingsOps} settlements={[]} />)
    expect(screen.getByText(en.bookingsOps.empty)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Booking payout reconciliation' })).toHaveAttribute('href', '/en/admin/bookings/reconciliation')
    expect(screen.getByRole('link', { name: 'Payment exceptions' })).toHaveAttribute('href', '/en/admin/bookings/exceptions')
    expect(screen.getByRole('link', { name: 'Pilot approvals' })).toHaveAttribute('href', '/en/admin/bookings/pilot')
  })
})
