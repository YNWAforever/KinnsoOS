import type {Environment} from '../contracts/capabilities.ts';

/**
 * Walk routes may run on a preview without synthetic mode. Recording still needs its own
 * gates (consent, a connected telemetry capability and `KINNSO_SYNTHETIC_RUN` off).
 */
export function walkRouteEnabled(env: Environment) {
  if (env.KINNSO_ENVIRONMENT === 'local') return true;
  return env.VERCEL_ENV === 'preview' && (env.KINNSO_SYNTHETIC_RUN === 'true' || env.KINNSO_WALK_ROUTE === 'true');
}
