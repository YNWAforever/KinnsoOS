import Link from 'next/link'
import { notFound } from 'next/navigation'
import { RecordPayoutReceiptForm } from '@/components/kinnso/admin/bookings/RecordPayoutReceiptForm'
import { RefundBookingForm } from '@/components/kinnso/admin/bookings/RefundBookingForm'
import { requireOpsPage } from '@/lib/admin/guard'
import { paymentExceptionCopy } from '@/lib/bookings/payment-exception-copy'
import { payoutReconciliationCopy } from '@/lib/bookings/payout-reconciliation-copy'
import { listPayoutReconciliation, parseReconciliationFilters, reconciliationSearch } from '@/lib/bookings/payout-reconciliation'
import { bookingAllowsRefund } from '@/lib/bookings/refund-eligibility'
import { isLocale } from '@/lib/i18n/config'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export default async function BookingPayoutReconciliationPage({
  params, searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ after?: string | string[]; booking?: string | string[] }>
}) {
  const { locale } = await params
  if (!isLocale(locale)) notFound()
  const supabase = await createSupabaseServerClient()
  await requireOpsPage(supabase, locale)
  const filters = parseReconciliationFilters(await searchParams)
  const [report, rank] = await Promise.all([
    filters.success ? listPayoutReconciliation(supabase, filters.data).catch(() => null) : Promise.resolve(null),
    supabase.rpc('is_active_ops_role', { p_min: 'admin' }),
  ])
  const canRefund = !rank.error && rank.data === true
  const text = payoutReconciliationCopy(locale)
  const refundText = paymentExceptionCopy(locale)
  const base = `/${locale}/admin/bookings/reconciliation`
  const unit = locale === 'zh-hk' || locale === 'zh-tw' ? '最小貨幣單位' : 'minor units'

  return (
    <main className="k-container space-y-5 py-10">
      <Link href={`/${locale}/admin/bookings`} className="k-btn-ghost">{text.bookings}</Link>
      <h1 className="text-3xl font-black text-kinnso-ink">{text.title}</h1>
      {!report || !filters.success ? <p role="alert">{filters.success ? text.unavailable : text.invalid}</p> : <>
        <nav className="flex flex-wrap gap-3">
          <a className="k-btn-ghost" href={`/api/admin/booking-payout-reconciliation${reconciliationSearch(filters.data)}`}>{text.export}</a>
          {filters.data.after || filters.data.booking ? <Link className="k-btn-ghost" href={base}>{text.title}</Link> : null}
        </nav>
        {report.rows.length === 0 ? <p>{text.empty}</p> : (
          <ul className="divide-y divide-kinnso-cream2">
            {report.rows.map(row => (
              <li key={row.bookingId} className="space-y-3 py-4 break-words">
                <h2 className="font-bold">{text.booking} {row.bookingId}</h2>
                <p className="text-sm">{row.bookingStatus} · {row.settlementStatus ?? '—'} · {row.currency} {row.grossMinor ?? '—'} {unit}</p>
                <div className="flex flex-wrap gap-x-4 text-sm text-kinnso-muted">
                  {[row.checkoutId, row.paymentIntentId, row.refundId].filter(Boolean).map(reference => <span key={reference}>{reference}</span>)}
                </div>
                {row.issues.length > 0 ? <ul className="text-sm text-red-700">
                  {row.issues.map(issue => <li key={issue}>
                    {Object.hasOwn(text.issues, issue) ? text.issues[issue as keyof typeof text.issues] : issue}
                  </li>)}
                </ul> : null}
                {row.legs.map(leg => (
                  <section key={leg.kind} className="space-y-2 rounded-lg border border-kinnso-cream2 p-3">
                    <h3 className="font-semibold">{text.legs[leg.kind]}</h3>
                    <p className="text-sm">{row.currency} {leg.amountMinor ?? '—'} {unit} · {text.states[leg.state]}</p>
                    {[...new Set([leg.paidReference, leg.lastReference, leg.recoveryReference].filter(Boolean))].map(reference => (
                      <p className="text-sm text-kinnso-muted" key={reference}>{reference}</p>
                    ))}
                    {report.canRecord && row.issues.length === 0
                      && (leg.state === 'pending' || leg.state === 'retry_required' || leg.state === 'recovery_required')
                      ? <RecordPayoutReceiptForm locale={locale} bookingId={row.bookingId} leg={leg.kind} recovery={leg.state === 'recovery_required'} />
                      : null}
                  </section>
                ))}
                {bookingAllowsRefund(row) ? (
                  canRefund
                    ? <RefundBookingForm bookingId={row.bookingId} locale={locale} />
                    : <p className="text-sm">{refundText.refundAdminOnly}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {report.nextAfter ? (
          <Link className="k-btn-ghost" href={`${base}${reconciliationSearch({ ...filters.data, after: report.nextAfter })}`}>
            {text.next}
          </Link>
        ) : null}
      </>}
    </main>
  )
}
