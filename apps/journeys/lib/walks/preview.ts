import type {Environment} from '../contracts/capabilities.ts';
import {authoredLanguage} from '../seo/public-language.ts';
import {enabledPilotPlans, type PilotPlan} from './plans.ts';

/**
 * Walk routes may run on a preview without synthetic mode. Recording still needs its own
 * gates (consent, a connected telemetry capability and `KINNSO_SYNTHETIC_RUN` off).
 */
export function walkRouteEnabled(env: Environment) {
  if (env.KINNSO_ENVIRONMENT === 'local') return true;
  return env.VERCEL_ENV === 'preview' && (env.KINNSO_SYNTHETIC_RUN === 'true' || env.KINNSO_WALK_ROUTE === 'true');
}

/**
 * The one public availability decision for a walk page. The route must be enabled in this
 * deployment, its market must be on, and the language must be the authored one. Studio reads
 * the same answer so it never advertises a walk that the public page would not serve.
 */
export function previewWalk(locale: string, walkId: string): PilotPlan | null {
  if (!walkRouteEnabled(process.env)) return null;
  const language = authoredLanguage(locale);
  if (!language) return null;
  return enabledPilotPlans().find(plan => plan.locale === language && plan.id === walkId) ?? null;
}
