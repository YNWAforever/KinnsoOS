import type { Environment } from '../contracts/capabilities.ts';
import { walkRouteEnabled } from './preview.ts';

/** The street kit is on wherever walk routes are available; disable explicitly if needed. */
export function walkKitEnabled(env: Environment) {
  if (env.KINNSO_WALK_KIT === 'false') return false;
  return walkRouteEnabled(env);
}
