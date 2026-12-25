import Link from 'next/link'
import type { Locale } from '@/lib/i18n/config'
import type { Messages } from '@/lib/i18n/messages/en'
import type { OpsBookingSettlementRow } from '@/lib/bookings/types'
import { paymentExceptionCopy } from '@/lib/bookings/payment-exception-copy'
import { payoutReconciliationCopy } from '@/lib/bookings/payout-reconciliation-copy'

export type AdminBookingsMessages = Messages['bookingsOps']

export interface AdminBookingsViewProps {
  locale: Locale
  t: AdminBookingsMessages
  settlements: OpsBookingSettlementRow[]
}

export function AdminBookingsView({ locale, t, settlements }: AdminBookingsViewProps) {
  const reconciliation = `/${locale}/admin/bookings/reconciliation`
  const reconciliationText = payoutReconciliationCopy(locale)
  return (
    <main className="k-container py-10">
      <h1 className="text-3xl font-black text-kinnso-ink">{t.title}</h1>
      <nav className="mt-3 flex flex-wrap gap-2">
        <Link href={`/${locale}/admin/bookings/alerts`} className="k-btn-ghost">
          {locale === 'zh-hk' || locale === 'zh-tw' ? '商務警示' : 'Commerce alerts'}
        </Link>
        <Link href={`/${locale}/admin/bookings/exceptions`} className="k-btn-ghost">
          {paymentExceptionCopy(locale).title}
        </Link>
        <Link href={`/${locale}/admin/bookings/pilot`} className="k-btn-ghost">
          {locale === 'zh-hk' || locale === 'zh-tw' ? '試行批准' : 'Pilot approvals'}
        </Link>
        <Link href={reconciliation} className="k-btn-ghost">{reconciliationText.title}</Link>
      </nav>
      <div className="mt-6 overflow-hidden rounded-2xl border border-kinnso-cream2 bg-white shadow-kinnso">
        <div className="grid grid-cols-1 gap-3 border-b border-kinnso-cream2 px-4 py-3 text-xs font-bold uppercase text-kinnso-muted sm:grid-cols-[1fr_160px_160px_160px_120px_180px]">
          <span>{t.colExperience}</span>
          <span>{t.colMerchantPayout}</span>
          <span>{t.colCreatorCommission}</span>
          <span>{t.colKinnsoCommission}</span>
          <span>{t.colStatus}</span>
          <span />
        </div>
        {settlements.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-sm text-kinnso-muted">{t.empty}</p>
          </div>
        ) : (
          settlements.map((row) => (
            <div
              key={row.id}
              className="grid grid-cols-1 gap-3 border-b border-kinnso-cream2 px-4 py-4 last:border-b-0 sm:grid-cols-[1fr_160px_160px_160px_120px_180px] sm:items-center"
            >
              <h2 className="font-bold text-kinnso-ink">{row.experienceTitle}</h2>
              <span className="text-sm text-kinnso-muted">
                {row.currency} {row.merchantPayoutAmount.toFixed(2)} ({row.merchantPayoutStatus})
              </span>
              <span className="text-sm text-kinnso-muted">
                {row.creatorCommissionAmount === null
                  ? t.noCreatorLeg
                  : `${row.currency} ${row.creatorCommissionAmount.toFixed(2)} (${row.creatorCommissionStatus})`}
              </span>
              <span className="text-sm text-kinnso-muted">
                {row.currency} {row.kinnsoCommissionAmount.toFixed(2)} ({row.kinnsoCommissionStatus})
              </span>
              <span className="text-sm text-kinnso-muted">{row.status}</span>
              <Link
                className="k-btn-ghost text-sm"
                href={`${reconciliation}?booking=${encodeURIComponent(row.bookingId)}`}
                aria-label={`${reconciliationText.title}: ${row.experienceTitle}`}
              >
                {reconciliationText.title}
              </Link>
            </div>
          ))
        )}
      </div>
    </main>
  )
}

export default AdminBookingsView
