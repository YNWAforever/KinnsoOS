import { createSupabasePublicClient } from '@/lib/supabase/public'

export type PublicAvailability = {
  id: string
  date: string
  remaining: number
}

/**
 * Anon-safe list of open, future dates for one experience, for the public
 * booking widget. RLS (experience_availability_public_read) already restricts
 * to status='open', date >= current_date, and a bookable (published +
 * active-merchant) experience — filters here are for clarity/index use, same
 * convention as getExperiencesForSitemap. Sold-out dates (remaining=0) are
 * still returned, not filtered out, so the widget can render them as
 * disabled/"sold out" rather than silently vanishing.
 */
export async function listPublicAvailability(experienceId: string): Promise<PublicAvailability[]> {
  const supabase = createSupabasePublicClient()
  const { data, error } = await supabase.rpc('list_public_availability', {
    p_experience_id: experienceId,
  })
  if (error) throw error
  return (data ?? []).map((r) => ({
    id: r.id as string,
    date: r.date as string,
    remaining: Math.max(0, r.remaining as number),
  }))
}
