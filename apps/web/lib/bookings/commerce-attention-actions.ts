'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { formError, type ActionResult } from '@/lib/admin/result'
import { isLocale } from '@/lib/i18n/config'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export async function closeRefundAlert(locale: string, attemptId: string, form: FormData): Promise<ActionResult<{ id: string }>> {
  if (!isLocale(locale) || !(form instanceof FormData) || !z.string().uuid().safeParse(attemptId).success) {
    return formError('Invalid refund alert.')
  }
  const reason = z.string().trim().min(1).max(500).safeParse(form.get('reason'))
  if (form.get('verified') !== 'yes' || !reason.success) {
    return formError('Confirm the original payment was checked and enter your evidence.')
  }
  try {
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.rpc('close_booking_refund_alert', {
      p_attempt_id: attemptId, p_reason: reason.data,
    })
    if (error || data !== true) return formError('The alert could not be closed. Refresh and review its current status.')
    revalidatePath(`/${locale}/admin/bookings/alerts`)
    return { ok: true, id: attemptId }
  } catch {
    return formError('The alert could not be closed. Refresh and review its current status.')
  }
}
