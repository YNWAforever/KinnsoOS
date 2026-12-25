'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { formError, type ActionResult } from '@/lib/admin/result'
import { isLocale } from '@/lib/i18n/config'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const errors: Record<string, string> = {
  forbidden: 'Only an active Ops admin can change pilot approvals.',
  pilot_traveler_not_eligible: 'No active non-anonymous traveler account matches that email.',
  pilot_slot_unavailable: 'Choose an open, future slot for a published experience.',
  approval_not_found: 'That approval is no longer active. Refresh before retrying.',
  invalid_pilot_traveler: 'Enter the traveler email address.',
  invalid_pilot_approval: 'Enter a seat limit from 1 to 10, an expiry from 1 to 168 hours, a reference and a reason.',
  invalid_revocation_reason: 'Enter a short reason.',
}

function actionError(error: { message?: string } | null): string {
  for (const [code, message] of Object.entries(errors)) {
    if (error?.message?.includes(code)) return message
  }
  return 'The pilot approval could not be saved. Refresh and try again.'
}

const grantSchema = z.object({
  travelerEmail: z.string().trim().email().max(254),
  availabilityId: z.string().uuid(),
  seatLimit: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(z.number().int().min(1).max(10)),
  approvalReference: z.string().trim().min(1).max(128),
  expiresInHours: z.string().regex(/^\d{1,3}$/).transform(Number).pipe(z.number().int().min(1).max(168)),
  reason: z.string().trim().min(1).max(500),
})

export async function grantBookingPilotApproval(
  locale: string, form: FormData,
): Promise<ActionResult<{ travelerUserId: string }>> {
  if (!isLocale(locale) || !(form instanceof FormData)) return formError('Invalid pilot details.')
  const parsed = grantSchema.safeParse({
    travelerEmail: form.get('travelerEmail'), availabilityId: form.get('availabilityId'),
    seatLimit: form.get('seatLimit'), approvalReference: form.get('approvalReference'),
    expiresInHours: form.get('expiresInHours'), reason: form.get('reason'),
  })
  if (!parsed.success) return formError(errors.invalid_pilot_approval)
  const input = parsed.data
  try {
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.rpc('admin_set_booking_pilot_approval', {
      p_traveler_email: input.travelerEmail, p_availability_id: input.availabilityId,
      p_seat_limit: input.seatLimit, p_approval_reference: input.approvalReference,
      p_expires_in_hours: input.expiresInHours, p_reason: input.reason,
    })
    if (error) return formError(actionError(error))
    const saved = z.object({ travelerUserId: z.string().uuid(), availabilityId: z.string().uuid() }).safeParse(data)
    if (!saved.success) return formError('The approval could not be confirmed. Refresh before retrying.')
    revalidatePath(`/${locale}/admin/bookings/pilot`)
    return { ok: true, travelerUserId: saved.data.travelerUserId }
  } catch {
    return formError('The approval could not be confirmed. Refresh before retrying.')
  }
}

export async function revokeBookingPilotApproval(
  locale: string, travelerUserId: string, availabilityId: string, form: FormData,
): Promise<ActionResult<{ travelerUserId: string }>> {
  if (!isLocale(locale) || !(form instanceof FormData)
    || !z.string().uuid().safeParse(travelerUserId).success
    || !z.string().uuid().safeParse(availabilityId).success) return formError('Invalid pilot approval.')
  const reason = z.string().trim().min(1).max(500).safeParse(form.get('reason'))
  if (!reason.success) return formError(errors.invalid_revocation_reason)
  try {
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.rpc('admin_revoke_booking_pilot_approval', {
      p_traveler_user_id: travelerUserId, p_availability_id: availabilityId, p_reason: reason.data,
    })
    if (error || data !== true) return formError(actionError(error))
    revalidatePath(`/${locale}/admin/bookings/pilot`)
    return { ok: true, travelerUserId }
  } catch {
    return formError('The revocation could not be confirmed. Refresh before retrying.')
  }
}
