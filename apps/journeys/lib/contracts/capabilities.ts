import { pilotInterestNotice } from '../pilot-interest/notice.ts';

export type CapabilityMode = 'demo' | 'connected' | 'unavailable';
export type ErrorCode = 'AUTH_REQUIRED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'NOTICE_CHANGED' | 'PILOT_REVIEW_REQUIRED' | 'ATTESTATION_REQUIRED' | 'SOURCE_REQUIRED' | 'INVALID' | 'UNAVAILABLE';
export type ApiResult<T> = { ok: true; data: T } | {
  ok: false; code: ErrorCode; retryable: boolean; requestId: string;
};
export type Environment = Record<string, string | undefined>;
export type Capability = {
  mode: CapabilityMode; dataOwner: 'backend'; session: boolean;
  visibility: 'public' | 'private'; transactionOwner: 'backend';
};

export function backendTarget(env: Environment) {
  try {
    const origin = new URL(env.KINNSO_SUPABASE_URL ?? '');
    if (origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) return null;
    const local = env.KINNSO_ENVIRONMENT === 'local' &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname);
    if (origin.protocol !== 'https:' && !(local && origin.protocol === 'http:')) return null;
    if (origin.origin !== env.KINNSO_APPROVED_SUPABASE_ORIGIN ||
        origin.origin !== env.KINNSO_LEGACY_AUTH_ORIGIN) return null;
    const key = env.KINNSO_SUPABASE_PUBLISHABLE_KEY ?? '';
    if (!key || key.startsWith('sb_secret_')) return null;
    if (!key.startsWith('sb_publishable_')) {
      const payload = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString());
      if (payload.role !== 'anon') return null;
    }
    return { origin: origin.origin, key };
  } catch { return null; }
}

export function isLocalMediaOrigin(origin:string,env:Environment):boolean {
  return origin==='http://127.0.0.1:58421' ||
    (env.KINNSO_TEST_PROJECT==='kinnsoos-public-it-20261106' && origin==='http://127.0.0.1:59721') ||
    (/^kinnsoos-integration-[a-f0-9]{12}$/.test(env.KINNSO_TEST_PROJECT ?? '') && origin==='http://127.0.0.1:59621') ||
    (env.CI==='true' && env.KINNSO_TEST_PROJECT==='kinnso-v3' && origin==='http://127.0.0.1:54421');
}

/** Upload readiness is separate from owner-authenticated reads of existing media. */
export function mediaRuntimeConfigured(env: Environment): boolean {
  const target = backendTarget(env);
  if (!target) return false;
  try {
    if (env.KINNSO_MEDIA_RUNTIME === 'unified') {
      const origin = new URL(target.origin);
      const local = env.KINNSO_ENVIRONMENT === 'local' && origin.protocol === 'http:';
      if (local && !isLocalMediaOrigin(target.origin,env)) return false;
      const key = env.KINNSO_SUPABASE_SECRET_KEY ?? '';
      if (!key || /\s/.test(key)) return false;
      if (key.startsWith('sb_secret_')) return key.length > 'sb_secret_'.length;
      const parts = key.split('.');
      if (parts.length !== 3 || parts.some(part => !part)) return false;
      const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
      return claims.role === 'service_role' && (local ||
        (origin.hostname.endsWith('.supabase.co') && claims.ref === origin.hostname.slice(0, -'.supabase.co'.length)));
    }
    if (env.KINNSO_MEDIA_RUNTIME) return false;
    const service = env.KINNSO_SERVICES_ORIGIN;
    if (!service || service !== env.KINNSO_APPROVED_SERVICES_ORIGIN) return false;
    const origin = new URL(service);
    if (origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) return false;
    return origin.protocol === 'https:' ||
      (env.KINNSO_ENVIRONMENT === 'local' && origin.origin === 'http://127.0.0.1:3492');
  } catch { return false; }
}

export function shareReceiptKeyring(env:Environment):{active:string;keys:Record<string,string>}|null {
 try{
  const active=env.KINNSO_SHARE_RECEIPT_ACTIVE_KEY,raw=env.KINNSO_SHARE_RECEIPT_KEYS;
  if(!active||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(active)||!raw||raw.length>8192)return null;
  const keys:unknown=JSON.parse(raw);if(!keys||typeof keys!=='object'||Array.isArray(keys))return null;
  const entries=Object.entries(keys);if(entries.length<1||entries.length>8)return null;
  for(const [id,key] of entries){if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(id)||typeof key!=='string'||!/^[A-Za-z0-9+/]{43}=$/.test(key))return null;
   const bytes=Buffer.from(key,'base64');if(bytes.length!==32||bytes.toString('base64')!==key)return null;
  }
  if(!Object.hasOwn(keys,active))return null;return {active,keys:keys as Record<string,string>};
 }catch{return null;}
}
export const shareRecoveryConfigured=(env:Environment)=>shareReceiptKeyring(env)!==null;

export function capabilities(env: Environment): Record<string, Capability> {
  const configured = backendTarget(env) !== null;
  const ready = new Set((env.KINNSO_ENABLED_CAPABILITIES ?? '').split(','));
  const localOnly = ['tripIntent', 'offerDiscovery', 'merchantOfferPublication', 'smeReadBridge', 'matchedBriefHandoff'];
  return Object.fromEntries(['auth', 'catalog', 'trips', 'bookmarks', 'media', 'mediaUpload', 'sharing', 'shareRecovery', 'creator', 'merchant', 'ops', 'pilot', 'pilotInterest', 'notifications', 'agent', 'telemetry', 'conversation', 'creatorBriefHandoff', 'booking', 'payment', ...localOnly]
    .map((name) => [name, {
      mode: configured && (name === 'auth' || name === 'catalog' ||
        (name === 'shareRecovery' ? ready.has('sharing') && shareRecoveryConfigured(env) : name === 'mediaUpload' ? ready.has('media') && mediaRuntimeConfigured(env) :
          name === 'pilotInterest' ? pilotInterestNotice(env) !== null :
          ready.has(name) && !['booking', 'payment', ...localOnly].includes(name))) ? 'connected' : 'unavailable',
      dataOwner: 'backend', session: !['catalog', 'sharing'].includes(name),
      visibility: name === 'catalog' ? 'public' : 'private', transactionOwner: 'backend',
    } satisfies Capability]));
}
