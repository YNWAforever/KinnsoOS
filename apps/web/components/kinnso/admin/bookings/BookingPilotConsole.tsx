'use client'

import { useActionState } from 'react'
import type { ActionResult } from '@/lib/admin/result'
import { grantBookingPilotApproval, revokeBookingPilotApproval } from '@/lib/bookings/booking-pilot-actions'
import type { BookingPilotConsoleData } from '@/lib/bookings/booking-pilot-console'
import type { Locale } from '@/lib/i18n/config'

function RevokePilotApprovalForm({ locale, travelerUserId, availabilityId }: {
  locale: Locale; travelerUserId: string; availabilityId: string
}) {
  const chinese = locale === 'zh-hk' || locale === 'zh-tw'
  const [result, submit, pending] = useActionState((
    _previous: ActionResult<{ travelerUserId: string }> | null, form: FormData,
  ) => revokeBookingPilotApproval(locale, travelerUserId, availabilityId, form), null)
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold">{chinese ? '撤銷' : 'Revoke'}</summary>
      <form action={submit} className="mt-2 flex flex-wrap items-end gap-2">
        <label className="flex flex-col">
          {chinese ? '原因' : 'Reason'}
          <input name="reason" required maxLength={500} disabled={pending} className="k-input" />
        </label>
        <button type="submit" disabled={pending} className="k-btn-ghost">
          {chinese ? '撤銷批准' : 'Revoke approval'}
        </button>
        {result ? <p role={result.ok ? 'status' : 'alert'}>{result.ok ? (chinese ? '已撤銷' : 'Revoked') : result.errors.form?.[0]}</p> : null}
      </form>
    </details>
  )
}

export function BookingPilotConsole({ locale, data }: { locale: Locale; data: BookingPilotConsoleData }) {
  const chinese = locale === 'zh-hk' || locale === 'zh-tw'
  const [result, submit, pending] = useActionState((
    _previous: ActionResult<{ travelerUserId: string }> | null, form: FormData,
  ) => grantBookingPilotApproval(locale, form), null)
  return (
    <div className="space-y-6">
      {data.canManage ? (
        <section aria-labelledby="pilot-grant-heading" className="rounded-2xl border border-kinnso-cream2 bg-white p-4">
          <h2 id="pilot-grant-heading" className="font-bold">{chinese ? '批准旅客' : 'Approve traveler'}</h2>
          {data.slots.length === 0 ? <p className="mt-2 text-sm">{chinese ? '沒有可供預訂的日期。' : 'No open bookable slots.'}</p> : (
            <form action={submit} className="mt-3 grid gap-3 sm:grid-cols-2" aria-busy={pending}>
              <label className="flex flex-col text-sm">{chinese ? '旅客電郵' : 'Traveler email'}
                <input name="travelerEmail" type="email" required maxLength={254} disabled={pending} className="k-input" />
              </label>
              <label className="flex flex-col text-sm">{chinese ? '日期' : 'Slot'}
                <select name="availabilityId" required disabled={pending} className="k-input">
                  {data.slots.map(slot => (
                    <option key={slot.availabilityId} value={slot.availabilityId}>
                      {slot.experienceTitle} — {slot.slotDate}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col text-sm">{chinese ? '名額上限' : 'Seat limit'}
                <input name="seatLimit" type="number" min={1} max={10} defaultValue={1} required disabled={pending} className="k-input" />
              </label>
              <label className="flex flex-col text-sm">{chinese ? '有效時數' : 'Hours valid'}
                <input name="expiresInHours" type="number" min={1} max={168} defaultValue={24} required disabled={pending} className="k-input" />
              </label>
              <label className="flex flex-col text-sm">{chinese ? '批准參考編號' : 'Approval reference'}
                <input name="approvalReference" required maxLength={128} disabled={pending} className="k-input" />
              </label>
              <label className="flex flex-col text-sm">{chinese ? '原因' : 'Reason'}
                <input name="reason" required maxLength={500} disabled={pending} className="k-input" />
              </label>
              <button type="submit" disabled={pending} className="k-btn-ghost justify-self-start sm:col-span-2">
                {chinese ? '批准' : 'Grant approval'}
              </button>
              {result ? <p role={result.ok ? 'status' : 'alert'} className="sm:col-span-2">{result.ok ? (chinese ? '已批准' : 'Approval saved.') : result.errors.form?.[0]}</p> : null}
            </form>
          )}
        </section>
      ) : null}
      <section aria-labelledby="pilot-list-heading">
        <h2 id="pilot-list-heading" className="font-bold">{chinese ? '試行批准' : 'Pilot approvals'}</h2>
        {data.approvals.length === 0 ? <p className="mt-2 text-sm">{chinese ? '沒有批准記錄。' : 'No approvals.'}</p> : (
          <ul className="mt-3 divide-y divide-kinnso-cream2 rounded-2xl border border-kinnso-cream2 bg-white">
            {data.approvals.map(approval => (
              <li key={`${approval.travelerUserId}-${approval.availabilityId}`} className="space-y-2 p-4">
                <div className="flex flex-wrap justify-between gap-2">
                  <h3 className="font-semibold">{approval.travelerEmail ?? approval.travelerUserId}</h3>
                  <span className="text-sm">{approval.status}</span>
                </div>
                <p className="text-sm">{approval.experienceTitle} · {approval.slotDate} · {approval.seatLimit} · {approval.approvalReference}</p>
                <p className="break-all text-xs text-kinnso-muted">{approval.availabilityId} · {approval.expiresAt}</p>
                {data.canManage && approval.status === 'active'
                  ? <RevokePilotApprovalForm locale={locale} travelerUserId={approval.travelerUserId} availabilityId={approval.availabilityId} />
                  : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
