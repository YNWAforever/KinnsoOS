'use client'

import { useActionState } from 'react'
import { useRouter } from 'next/navigation'
import { adminCancelAndRefundBookingAction } from '@/lib/bookings/actions'
import { paymentExceptionCopy } from '@/lib/bookings/payment-exception-copy'
import type { Locale } from '@/lib/i18n/config'

export function RefundBookingForm({ bookingId, locale }: { bookingId: string; locale: Locale }) {
  const t = paymentExceptionCopy(locale)
  const router = useRouter()
  const [result, submit, pending] = useActionState(async (
    _previous: Awaited<ReturnType<typeof adminCancelAndRefundBookingAction>> | null,
    formData: FormData,
  ) => {
    const reason = formData.get('reason')
    return adminCancelAndRefundBookingAction({
      bookingId,
      reason: typeof reason === 'string' ? reason : '',
    })
  }, null)

  return (
    <form action={submit} className="mt-3 flex flex-wrap items-end gap-2" aria-busy={pending}>
      {result?.ok ? (
        <>
          <p role="status" className="text-sm">{t.refunded}</p>
          <button type="button" className="k-btn-ghost text-sm" onClick={() => router.refresh()}>{t.refresh}</button>
        </>
      ) : (
        <>
          <label className="flex flex-col text-sm">
            {t.refundReason}
            <input name="reason" required maxLength={500} disabled={pending} className="k-input" />
          </label>
          <button type="submit" disabled={pending} className="k-btn-ghost text-sm disabled:opacity-50">
            {pending ? t.refunding : t.refund}
          </button>
          {result ? <p role="alert" className="w-full text-sm text-red-600">{result.errors.form?.[0] ?? t.refundFailed}</p> : null}
        </>
      )}
    </form>
  )
}
