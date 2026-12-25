'use client'

import { useActionState } from 'react'
import type { ActionResult } from '@/lib/admin/result'
import type { Locale } from '@/lib/i18n/config'
import { closeRefundAlert } from '@/lib/bookings/commerce-attention-actions'

export function CloseRefundAlertForm({ locale, attemptId }: { locale: Locale; attemptId: string }) {
  const chinese = locale === 'zh-hk' || locale === 'zh-tw'
  const [result, submit, pending] = useActionState((
    _previous: ActionResult<{ id: string }> | null, form: FormData,
  ) => closeRefundAlert(locale, attemptId, form), null)
  const close = chinese ? '關閉警示' : 'Close alert'
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold">{close}</summary>
      <form action={submit} aria-label={close}>
        <fieldset disabled={pending} className="mt-2 grid gap-2">
          <label className="flex gap-2">
            <input name="verified" type="checkbox" value="yes" required />
            {chinese ? '我已查核原付款，確認沒有退款或待處理退款。' : 'I checked the original payment and verified that no refund succeeded or is pending.'}
          </label>
          <label className="grid gap-1">
            {chinese ? '查核證據' : 'Verification evidence'}
            <input className="k-input" name="reason" maxLength={500} required />
          </label>
          <button className="k-btn-ghost justify-self-start" type="submit">{close}</button>
        </fieldset>
        {result && !result.ok ? <p role="alert">{result.errors.form?.[0]}</p> : null}
      </form>
    </details>
  )
}
