import { NextResponse } from 'next/server'
import { safeEqual } from '@/lib/http/safe-equal'
import { createSupabaseServiceClient } from '@/lib/supabase/service'

/**
 * Bounded cleanup of expired checkout holds. Correctness does not depend on
 * this schedule: reservation checks compare expires_at with database time.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  const authorization = req.headers.get('authorization')
  if (!secret || !safeEqual(authorization, `Bearer ${secret}`)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }
  try {
    const { data, error } = await createSupabaseServiceClient().rpc('expire_booking_reservations', {
      p_limit: 200,
    })
    const expired = data && typeof data === 'object' && !Array.isArray(data)
      ? (data as { expired?: unknown }).expired
      : null
    if (error || typeof expired !== 'number' || !Number.isSafeInteger(expired) || expired < 0) {
      return NextResponse.json({ ok: false, error: 'expiry failed' }, { status: 500 })
    }
    return NextResponse.json({ ok: true, expired })
  } catch {
    return NextResponse.json({ ok: false, error: 'expiry failed' }, { status: 500 })
  }
}
