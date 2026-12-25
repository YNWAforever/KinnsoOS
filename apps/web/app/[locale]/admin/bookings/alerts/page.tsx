import Link from 'next/link'
import { notFound } from 'next/navigation'
import { CloseRefundAlertForm } from '@/components/kinnso/admin/bookings/CloseRefundAlertForm'
import { ReconcileBookingRefundForm } from '@/components/kinnso/admin/bookings/ReconcileBookingRefundForm'
import { requireOpsPage } from '@/lib/admin/guard'
import { getCommerceAttention } from '@/lib/bookings/commerce-attention'
import { paymentExceptionCopy } from '@/lib/bookings/payment-exception-copy'
import { isLocale } from '@/lib/i18n/config'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export default async function CommerceAlertsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  if (!isLocale(locale)) notFound()
  const supabase = await createSupabaseServerClient()
  await requireOpsPage(supabase, locale)
  const queue = await getCommerceAttention(supabase).catch(() => null)
  const chinese = locale === 'zh-hk' || locale === 'zh-tw'
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
  const sections = [
    { kind: 'payment_exception', count: 'agingPaymentExceptions', label: chinese ? '逾時付款異常' : 'Aging payment exceptions' },
    { kind: 'refund_issue', count: 'refundIssues', label: chinese ? '待查核退款' : 'Refunds needing review' },
    { kind: 'booking_payout', count: 'overdueBookingPayouts', label: chinese ? '逾期預訂款項' : 'Overdue booking payouts' },
    { kind: 'payout_batch', count: 'overduePayoutBatches', label: chinese ? '逾期創作者付款批次' : 'Overdue creator payout batches' },
  ] as const
  const states: Record<string, string> = {
    ...paymentExceptionCopy(locale).reasons,
    started: chinese ? '未收到退款結果' : 'Refund outcome not recorded',
    provider_failed: chinese ? 'Stripe 回報退款失敗' : 'Stripe reported a failed refund',
    provider_unknown: chinese ? '退款結果未確認' : 'Provider outcome unknown',
    provider_pending: chinese ? '退款仍在處理' : 'Refund still pending',
    ledger_unrecorded: chinese ? '未確認退款入帳' : 'Successful refund not confirmed in the booking ledger',
    merchant: chinese ? '商戶款項' : 'Merchant payout',
    creator: chinese ? '創作者佣金' : 'Creator commission',
    pending: chinese ? '待付款' : 'Pending payout',
  }
  const base = `/${locale}/admin/bookings`
  return (
    <main className="k-container space-y-6 py-10">
      <Link href={base} className="k-btn-ghost">{chinese ? '返回預訂' : 'Back to bookings'}</Link>
      <h1 className="text-3xl font-black text-kinnso-ink">{chinese ? '商務警示' : 'Commerce alerts'}</h1>
      {!queue ? <p role="alert">{chinese ? '未能載入商務警示。' : 'Could not load commerce alerts.'}</p>
        : sections.map(section => (
          <section key={section.kind} aria-labelledby={`commerce-${section.kind}`} className="space-y-2">
            <h2 id={`commerce-${section.kind}`} className="text-lg font-semibold">
              {section.label} ({queue.snapshot[section.count]})
            </h2>
            {queue.snapshot[section.count] > 25 ? (
              <p className="text-sm">{chinese ? '顯示最早的 25 筆。' : 'Showing the oldest 25.'}</p>
            ) : null}
            <ul className="divide-y divide-kinnso-cream2">
              {queue.items.filter(item => item.kind === section.kind).map(item => {
                const href = item.kind === 'payout_batch' ? `/${locale}/admin/creators/payouts#batch-${item.id}`
                  : item.kind === 'payment_exception' || item.bookingStatus === 'pending_payment'
                    ? `${base}/exceptions#exception-${item.bookingId}`
                    : `${base}/reconciliation?booking=${item.bookingId}`
                return (
                  <li key={`${item.id}-${item.state}`} className="space-y-1 py-3">
                    <p className="font-medium">{Object.hasOwn(states, item.state) ? states[item.state] : item.state}</p>
                    <p className="text-sm">
                      <Link className="underline" href={href}>{item.bookingId ?? item.id}</Link>
                      {' · '}<time dateTime={item.dueAt}>{dates.format(new Date(item.dueAt))} UTC</time>
                    </p>
                    {queue.canClose && item.canClose
                      ? <CloseRefundAlertForm locale={locale} attemptId={item.id} /> : null}
                    {queue.canClose && item.kind === 'refund_issue' && item.bookingId
                      ? <ReconcileBookingRefundForm locale={locale} bookingId={item.bookingId} /> : null}
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
    </main>
  )
}
