import 'server-only';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { backendTarget } from '../../contracts/capabilities';
import type { SmeHandoffSnapshot } from './handoff-types';

function configuration() {
  const secret = process.env.KINNSO_SME_BRIDGE_SECRET;
  if (!secret || !/^[0-9a-f]{64}$/.test(secret)) return null;
  const target = backendTarget(process.env);
  const key = process.env.KINNSO_SUPABASE_SECRET_KEY || process.env.KINNSO_SUPABASE_SERVICE_ROLE_KEY;
  if (!target || !key || key === target.key || /\s/.test(key)) return null;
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
  return { origin: target.origin, key, secret };
}

export function handoffConfigured() {
  return configuration() !== null;
}

export async function rawBody(request: Request) {
  const limit = 65536;
  if (Number(request.headers.get('content-length')) > limit) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const buffer = Buffer.alloc(limit);
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return buffer.subarray(0, size);
      if (size + chunk.value.byteLength > limit) {
        await reader.cancel();
        return null;
      }
      buffer.set(chunk.value, size);
      size += chunk.value.byteLength;
    }
  } finally { reader.releaseLock(); }
}

// No caller credentials, redirects, dynamic RPC names or browser session persistence.
export function handoffService() {
  const config = configuration();
  if (!config) return null;
  const client = createClient(config.origin, config.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (url, options) => fetch(url, { ...options, redirect: 'error', cache: 'no-store' }) },
  });
  return {
    authentic(headers: Headers, raw: Uint8Array) {
      const timestamp = headers.get('x-kinnso-timestamp');
      const signature = headers.get('x-kinnso-signature');
      if (!timestamp || !/^[1-9]\d{9}$/.test(timestamp) ||
          Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 90 ||
          !signature || !/^[0-9a-f]{64}$/.test(signature)) return false;
      const expected = createHmac('sha256', config.secret)
        .update('kinnso.sme.v1\n' + timestamp + '\n').update(raw).digest();
      return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
    },
    async issue(actor: string, session: string, merchant: string, branch: string | null) {
      const code = 'ks1_' + randomBytes(32).toString('base64url');
      const { data, error } = await client.rpc('kinnso_sme_issue', {
        p_actor: actor, p_session: session, p_merchant: merchant, p_branch: branch,
        p_digest: createHash('sha256').update(code).digest('hex'),
      }).abortSignal(AbortSignal.timeout(8000));
      return { data, error, code };
    },
    async preview(digest: string) {
      return await client.rpc('kinnso_sme_preview', { p_digest: digest }).abortSignal(AbortSignal.timeout(8000));
    },
    async deliver(digest: string, snapshot: SmeHandoffSnapshot) {
      return await client.rpc('kinnso_sme_deliver', { p_digest: digest, p_snapshot: snapshot })
        .abortSignal(AbortSignal.timeout(8000));
    },
  };
}
