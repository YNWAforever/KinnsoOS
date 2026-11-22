import type { Environment } from '../contracts/capabilities.ts';

/** The street kit is on for local work and the synthetic preview; disable explicitly if needed. */
export function walkKitEnabled(env: Environment) {
  if (env.KINNSO_WALK_KIT === 'false') return false;
  return env.KINNSO_ENVIRONMENT === 'local' || (env.VERCEL_ENV === 'preview' && env.KINNSO_SYNTHETIC_RUN === 'true');
}
