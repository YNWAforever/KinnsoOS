import 'server-only'

import type { createSupabaseServerClient } from '@/lib/supabase/server'

export async function listMyBookingPilotSlots(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  experienceId: string,
): Promise<Map<string, number>> {
  const slots = new Map<string, number>()
  try {
    const { data, error } = await supabase.rpc('list_my_booking_pilot_slots', { p_experience_id: experienceId })
    if (error || !Array.isArray(data)) return slots
    for (const row of data) {
      if (typeof row?.availability_id !== 'string' || !row.availability_id || slots.has(row.availability_id)
        || !Number.isInteger(row.seats_left) || row.seats_left < 1 || row.seats_left > 10) return new Map()
      slots.set(row.availability_id, row.seats_left)
    }
  } catch {
    return new Map()
  }
  return slots
}
