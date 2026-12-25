'use client'

import { useActionState } from 'react'
import { reconcileVerifiedStripeRefund } from '@/lib/bookings/actions'
import type { Locale } from '@/lib/i18n/config'

export function ReconcileBookingRefundForm({ locale, bookingId }: { locale: Locale; bookingId: string }) {
  const chinese = locale === 'zh-hk' || locale === 'zh-tw'
  const [result, submit, pending] = useActionState(async (
    _previous: Awaited<ReturnType<typeof reconcileVerifiedStripeRefund>> | null, form: FormData,
  ) => reconcileVerifiedStripeRefund(locale, bookingId, form), null)
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold">{chinese ? '記錄已核實退款' : 'Record verified refund'}</summary>
      <form action={submit} className="mt-2 flex flex-wrap items-end gap-2" aria-busy={pending}>
        <label className="flex flex-col">
          {chinese ? 'Stripe 退款編號' : 'Stripe refund id'}
          <input name="refundId" required maxLength={256} pattern="re_[A-Za-z0-9_-]{1,252}" disabled={pending} className="k-input" />
        </label>
        <label className="flex flex-col">
          {chinese ? '對帳原因' : 'Reconciliation reason'}
          <input name="reason" required maxLength={500} disabled={pending} className="k-input" />
        </label>
        <button type="submit" disabled={pending} className="k-btn-ghost">
          {chinese ? '核實並記錄' : 'Verify and record'}
        </button>
        {result ? <p role={result.ok ? 'status' : 'alert'} className="w-full">
          {result.ok ? (chinese ? '已記錄退款。' : 'Refund recorded.') : result.errors.form?.[0]}
        </p> : null}
      </form>
    </details>
  )
}
