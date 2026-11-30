import 'server-only'
import { cache } from 'react'
import { createClient } from '@supabase/supabase-js'
import type { Database } from '@kinnso/db'
import { getSupabasePublicEnv } from '@/lib/env'
import {
  resolveConfiguredProductState,
  type ProductState,
} from '@/lib/product-state-config'

export { resolveConfiguredProductState }
export type { ProductState }

// The locale layout can prerender this public existence check for five minutes.
function createSessionAvailabilityClient() {
  const { url, anonKey } = getSupabasePublicEnv()
  return createClient<Database>(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: 'force-cache', next: { revalidate: 300 } }) },
  })
}

type PublicClient = ReturnType<typeof createSessionAvailabilityClient>

export async function getSessionsLive(client?: PublicClient): Promise<boolean> {
  try {
    const publicClient = client ?? createSessionAvailabilityClient()
    const upcoming = await publicClient
      .from('community_sessions')
      .select('id')
      .in('status', ['scheduled', 'live'])
      .limit(1)

    if (upcoming.error) throw upcoming.error
    if (upcoming.data?.length) return true

    const replay = await publicClient
      .from('community_sessions')
      .select('id')
      .eq('status', 'ended')
      .not('replay_url', 'is', null)
      .limit(1)

    if (replay.error) throw replay.error
    return Boolean(replay.data?.length)
  } catch {
    console.warn('product-state-sessions-query-failed')
    return false
  }
}

export const getProductState = cache(async (): Promise<ProductState> => ({
  ...resolveConfiguredProductState(),
  sessionsLive: await getSessionsLive(),
}))
