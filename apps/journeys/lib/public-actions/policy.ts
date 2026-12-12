import { callbackOrigin } from '../auth/callback-origin.ts';
import { backendTarget, type Environment } from '../contracts/capabilities.ts';

export type PublicAction = 'creator_collab' | 'merchant_contact' | 'rsvp' | 'waitlist';

// Server-rendered public pages and the POST handler must agree. Only the
// availability decision crosses the client boundary, never the environment.
export function actionAvailable(action: PublicAction, env: Environment): boolean {
  const target = backendTarget(env);
  if (!target || !callbackOrigin(env)) return false;
  switch (action) {
    case 'creator_collab':
    case 'merchant_contact':
      return Boolean(env.ENQUIRY_SUBMISSION_SECRET?.trim());
    case 'rsvp':
      return true;
    case 'waitlist': {
      const key = env.KINNSO_SUPABASE_SECRET_KEY || env.KINNSO_SUPABASE_SERVICE_ROLE_KEY;
      if (!key || /\s/.test(key)) return false;
      if (key.startsWith('sb_secret_')) return key.length > 'sb_secret_'.length;
      const parts = key.split('.');
      if (parts.length !== 3 || parts.some(part => !part)) return false;
      try {
        const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
        const host = new URL(target.origin).hostname;
        const local = env.KINNSO_ENVIRONMENT === 'local' && ['localhost', '127.0.0.1', '[::1]'].includes(host);
        return claims.role === 'service_role' && (local ||
          (host.endsWith('.supabase.co') && claims.ref === host.slice(0, -'.supabase.co'.length)));
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

export function registrationOpen(status: string, startsAt: string, durationMinutes: number) {
  return status === 'live' || (status === 'scheduled' && Number.isSafeInteger(durationMinutes) &&
    durationMinutes > 0 && Date.parse(startsAt) + durationMinutes * 60_000 > Date.now());
}
