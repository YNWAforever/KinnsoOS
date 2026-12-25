'use client'

import { useActionState } from 'react'
import { useRouter } from 'next/navigation'
import { reconcileHeldBookingCallback } from '@/lib/bookings/reconciliation-actions'
import { paymentExceptionCopy } from '@/lib/bookings/payment-exception-copy'
import type { Locale } from '@/lib/i18n/config'

export function ReconcileBookingCallbackForm({ bookingId, locale }: { bookingId: string; locale: Locale }) {
  const t = paymentExceptionCopy(locale)
  const router = useRouter()
  const [result, submit, pending] = useActionState(async (
    _previous: Awaited<ReturnType<typeof reconcileHeldBookingCallback>> | null,
    formData: FormData,
  ) => {
    const reason = formData.get('reason')
    return reconcileHeldBookingCallback(bookingId, typeof reason === 'string' ? reason : '')
  }, null)

  return (
    <form action={submit} className="mt-3 flex flex-wrap items-end gap-2" aria-busy={pending}>
      {result?.ok ? (
        <>
          <p role="status" className="text-sm">{t[result.outcome]}</p>
          <button type="button" className="k-btn-ghost text-sm" onClick={() => router.refresh()}>{t.refresh}</button>
        </>
      ) : (
        <>
          <label className="flex flex-col text-sm">
            {t.reason}
            <input name="reason" required maxLength={500} disabled={pending} className="k-input" />
          </label>
          <button type="submit" disabled={pending} className="k-btn-ghost text-sm disabled:opacity-50">
            {pending ? t.verifying : t.verify}
          </button>
          {result ? <p role="alert" className="w-full text-sm text-red-600">{result.errors.form?.[0] ?? t.failed}</p> : null}
        </>
      )}
    </form>
  )
}
