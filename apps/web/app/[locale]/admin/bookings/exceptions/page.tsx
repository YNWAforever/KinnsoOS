import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ReconcileBookingCallbackForm } from '@/components/kinnso/admin/bookings/ReconcileBookingCallbackForm'
import { RefundBookingForm } from '@/components/kinnso/admin/bookings/RefundBookingForm'
import { requireOpsPage } from '@/lib/admin/guard'
import { paymentExceptionCopy } from '@/lib/bookings/payment-exception-copy'
import { listOpsPaymentExceptions, type OpsPaymentException, type PaymentExceptionStatus } from '@/lib/bookings/payment-exception-queue'
import { exceptionAllowsRefund } from '@/lib/bookings/refund-eligibility'
import { isLocale } from '@/lib/i18n/config'
import { createSupabaseServerClient } from '@/lib/supabase/server'

function stripeAmount(row: OpsPaymentException, locale: string, missing: string) {
  if (row.amountMinor === null || !row.currency) return missing
  if (!/^[a-z]{3}$/i.test(row.currency)) return missing
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency: row.currency })
  return format.format(row.amountMinor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2))
}

export default async function PaymentExceptionsPage({ params, searchParams }: {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ status?: string | string[]; page?: string | string[] }>
}) {
  const { locale } = await params
  if (!isLocale(locale)) notFound()
  const supabase = await createSupabaseServerClient()
  await requireOpsPage(supabase, locale)
  const query = await searchParams
  const status: PaymentExceptionStatus = query.status === 'resolved' ? 'resolved' : 'open'
  const page = typeof query.page === 'string' && /^[1-9][0-9]{0,5}$/.test(query.page) ? Number(query.page) : 1
  const t = paymentExceptionCopy(locale)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
  const base = `/${locale}/admin/bookings/exceptions`
  const href = (filter: PaymentExceptionStatus, number: number) => `${base}?status=${filter}&page=${number}`
  const [queue, rank] = await Promise.all([
    listOpsPaymentExceptions(supabase, { status, page }).catch(() => null),
    supabase.rpc('is_active_ops_role', { p_min: 'admin' }),
  ])
  const canVerify = !rank.error && rank.data === true

  return (
    <main className="k-container py-10">
      <Link href={`/${locale}/admin/bookings`} className="k-btn-ghost">{t.bookings}</Link>
      <h1 className="mt-4 text-3xl font-black text-kinnso-ink">{t.title}</h1>
      <nav className="mt-4 flex gap-2" aria-label={t.title}>
        <Link href={href('open', 1)} aria-current={status === 'open' ? 'page' : undefined} className="k-btn-ghost">{t.open}</Link>
        <Link href={href('resolved', 1)} aria-current={status === 'resolved' ? 'page' : undefined} className="k-btn-ghost">{t.resolved}</Link>
      </nav>
      {!queue ? <p role="alert" className="mt-6 text-sm">{t.unavailable}</p> : (
        <>
          {queue.rows.length === 0 ? <p className="mt-6 text-sm">{t.empty}</p> : (
            <ul className="mt-6 divide-y divide-kinnso-cream2 rounded-2xl border border-kinnso-cream2 bg-white">
              {queue.rows.map(row => {
                const awaitingFacts = row.status === 'open' && row.bookingStatus === 'pending_payment' && row.reason === 'payment_details_missing'
                const reason = Object.hasOwn(t.reasons, row.reason) ? t.reasons[row.reason as keyof typeof t.reasons] : row.reason
                return (
                  <li id={`exception-${row.bookingId}`} key={row.bookingId} className="space-y-2 p-4">
                    <h2 className="font-bold text-kinnso-ink">{row.title || reason}</h2>
                    {row.title ? <p className="text-sm">{reason}</p> : null}
                    <dl className="grid gap-2 text-sm text-kinnso-muted sm:grid-cols-2">
                      <div><dt>{t.booking}</dt><dd className="break-all">{row.bookingId}</dd></div>
                      {row.checkoutId ? <div><dt>{t.checkout}</dt><dd className="break-all">{row.checkoutId}</dd></div> : null}
                      <div><dt>{t.amount}</dt><dd>{stripeAmount(row, locale, t.missingAmount)}</dd></div>
                      <div><dt>{row.resolvedAt ? t.closed : t.opened}</dt><dd>{date.format(new Date(row.resolvedAt ?? row.createdAt))} UTC</dd></div>
                    </dl>
                    {awaitingFacts ? (
                      canVerify
                        ? <ReconcileBookingCallbackForm bookingId={row.bookingId} locale={locale} />
                        : <p className="text-sm">{t.adminOnly}</p>
                    ) : exceptionAllowsRefund(row) ? (
                      canVerify
                        ? <RefundBookingForm bookingId={row.bookingId} locale={locale} />
                        : <p className="text-sm">{t.refundAdminOnly}</p>
                    ) : row.status === 'open' ? <p className="text-sm">{t.review}</p> : null}
                  </li>
                )
              })}
            </ul>
          )}
          <div className="mt-4 flex gap-2">
            {page > 1 ? <Link href={href(status, page - 1)} className="k-btn-ghost">{t.previous}</Link> : null}
            {queue.hasMore && page < 999999 ? <Link href={href(status, page + 1)} className="k-btn-ghost">{t.next}</Link> : null}
          </div>
        </>
      )}
    </main>
  )
}
