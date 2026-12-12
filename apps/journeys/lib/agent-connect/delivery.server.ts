import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { backendTarget } from '../contracts/capabilities';
import type { AgentDraft } from './draft';

function configuration() {
  if (process.env.KINNSO_AGENT_DELIVERY_ENABLED !== 'true') return null;
  const target = backendTarget(process.env);
  const key = process.env.KINNSO_SUPABASE_SECRET_KEY || process.env.KINNSO_SUPABASE_SERVICE_ROLE_KEY;
  if (!target || !key || key === target.key || /\s/.test(key)) return null;
  // Match Journeys' service credential checks. Supabase verifies the actual key.
  if (!/^sb_secret_[A-Za-z0-9_-]+$/.test(key)) {
    const parts = key.split('.');
    if (parts.length !== 3 || parts.some(part => !part)) return null;
    try {
      const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
      const host = new URL(target.origin).hostname;
      const local = process.env.KINNSO_ENVIRONMENT === 'local' && ['localhost', '127.0.0.1', '[::1]'].includes(host);
      if (claims.role !== 'service_role' || (!local &&
          (!host.endsWith('.supabase.co') || claims.ref !== host.slice(0, -'.supabase.co'.length)))) return null;
    } catch { return null; }
  }
  return { origin: target.origin, key };
}

export function deliveryConfigured() {
  return configuration() !== null;
}

export function tokenDigest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

// Keep the privileged client local. No incoming cookies, bearer or caller-selected RPC.
export function deliveryService() {
  const config = configuration();
  if (!config) return null;
  const client = createClient(config.origin, config.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (url, options) => fetch(url, { ...options, redirect: 'error', cache: 'no-store' }) },
  });
  return {
    async issue(actor: string, session: string, label: string, kind: AgentDraft['kind']) {
      const token = 'kp1_' + randomBytes(32).toString('base64url');
      const { data, error } = await client.rpc('kinnso_agent_issue', {
        p_actor: actor, p_session: session, p_label: label, p_kind: kind, p_digest: tokenDigest(token),
      }).abortSignal(AbortSignal.timeout(8000));
      return { data, error, token };
    },
    async authorized(digest: string) {
      return await client.rpc('kinnso_agent_authorized', { p_digest: digest })
        .abortSignal(AbortSignal.timeout(8000));
    },
    async submit(digest: string, requestId: string, draft: AgentDraft) {
      return await client.rpc('kinnso_agent_submit', { p_digest: digest, p_request: requestId, p_draft: draft })
        .abortSignal(AbortSignal.timeout(8000));
    },
  };
}
