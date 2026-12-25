import 'server-only'

import { createClient } from '@supabase/supabase-js'
import type { Database } from '@kinnso/db'

/**
 * Service-role Supabase client — bypasses RLS entirely. Seven documented
 * exceptions are permitted to use this: the Stripe webhook (design spec §4.5),
 * the Travelpayouts cron sync route (`app/api/cron/travelpayouts-sync`,
 * D-R3-9), the analytics retention cron route
 * (`app/api/cron/traveller-analytics-retention`), and the session waitlist
 * server action. The waitlist action uses
 * this client only for its final append after its honeypot and IP rate-limit
 * checks have succeeded; and the analytics ingestion route, only after strict
 * schema validation, the 15-minute timestamp bound, and journey throttle have
 * succeeded. Analytics writes are a flat, server-derived ledger upsert; this
 * client is never exposed to the browser. All are narrow, auditable server-side
 * writes. The server-only `http/server-rate-limit.ts` helper is the sixth
 * exception: agent/checkout ledger mutation with server-derived IP and fixed
 * limits. Their identity, tools and product writes retain the session client.
 * The held-callback reconciliation action uses it only to submit matching
 * Checkout facts retrieved directly from Stripe. Its RPC revalidates the
 * bound Ops admin session and records the decision atomically.
 * The checkout reservation action uses it for server-validated hold creation,
 * provider-session attachment and cleanup; the database rechecks the signed-in
 * traveler's slot approval on every write. The bounded reservation expiry cron
 * uses it to call the database sweeper. No reservation read is exposed.
 * No other request path in this codebase may import this file.
 */
export function createSupabaseServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set')
  return createClient<Database>(url!, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}
