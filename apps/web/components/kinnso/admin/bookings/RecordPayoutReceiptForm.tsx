'use client'

import { useActionState } from 'react'
import type { ActionResult } from '@/lib/admin/result'
import type { Locale } from '@/lib/i18n/config'
import { recordPayoutReceipt } from '@/lib/bookings/payout-reconciliation-actions'
import { payoutReconciliationCopy } from '@/lib/bookings/payout-reconciliation-copy'
import type { PayoutOutcome, ReconciliationLeg } from '@/lib/bookings/payout-reconciliation'

type Props = {
  locale: Locale
  bookingId: string
  leg: ReconciliationLeg['kind']
  recovery: boolean
}

export function RecordPayoutReceiptForm({ locale, bookingId, leg, recovery }: Props) {
  const t = payoutReconciliationCopy(locale)
  const [result, submit, pending] = useActionState(async (
    _previous: ActionResult<{ outcome: PayoutOutcome; replayed: boolean }> | null,
    form: FormData,
  ) => recordPayoutReceipt(locale, bookingId, leg, form), null)
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold">{t.record}</summary>
      <form action={submit} aria-label={`${t.record}: ${t.legs[leg]}`} className="mt-2">
        <fieldset disabled={pending} className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1">{t.result}
            <select name="outcome" className="k-input" required defaultValue={recovery ? 'recovered' : ''}>
              {recovery ? <option value="recovered">{t.recovered}</option> : <>
                <option value="" disabled>—</option>
                <option value="paid">{t.paid}</option>
                <option value="failed">{t.failed}</option>
              </>}
            </select>
          </label>
          <label className="grid gap-1">{t.reference}
            <input className="k-input" name="reference" maxLength={128} required />
          </label>
          <label className="grid gap-1">{t.amount}
            <input className="k-input" name="amountMinor" inputMode="numeric" pattern="[1-9][0-9]{0,15}" required />
          </label>
          <label className="grid gap-1">{t.currency}
            <input className="k-input" name="currency" maxLength={3} pattern="[A-Za-z]{3}" required />
          </label>
          <label className="grid gap-1 sm:col-span-2">{t.reason}
            <input className="k-input" name="reason" maxLength={500} required />
          </label>
          <button className="k-btn-ghost justify-self-start" type="submit" disabled={pending}>{t.record}</button>
        </fieldset>
        {result && (result.ok
          ? <p role="status">{result.replayed ? t.replayed : t.recorded}</p>
          : <p role="alert" className="text-red-700">{result.errors.form?.[0] ?? t.unavailable}</p>)}
      </form>
    </details>
  )
}
