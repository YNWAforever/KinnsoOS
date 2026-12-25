import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@kinnso/db'
import { z } from 'zod'

const approvalSchema = z.object({
  travelerUserId: z.string().uuid(),
  travelerEmail: z.string().nullable(),
  experienceId: z.string().uuid(),
  experienceTitle: z.string(),
  availabilityId: z.string().uuid(),
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  seatLimit: z.number().int().min(1).max(10),
  approvalReference: z.string(),
  expiresAt: z.string(),
  revokedAt: z.string().nullable(),
  status: z.enum(['active', 'expired', 'revoked']),
})
const slotSchema = z.object({
  availabilityId: z.string().uuid(),
  experienceId: z.string().uuid(),
  experienceTitle: z.string(),
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
})
const consoleSchema = z.object({
  canManage: z.boolean(),
  approvals: z.array(approvalSchema).max(100),
  slots: z.array(slotSchema).max(100),
})
export type BookingPilotConsoleData = z.infer<typeof consoleSchema>

export async function getBookingPilotConsole(
  supabase: SupabaseClient<Database>,
): Promise<BookingPilotConsoleData> {
  const { data, error } = await supabase.rpc('get_ops_booking_pilot_console')
  if (error) throw error
  return consoleSchema.parse(data)
}
