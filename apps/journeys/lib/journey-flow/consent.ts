import type {Environment} from '../contracts/capabilities.ts';

export const journeyConsentVersion = 'v2';
export const analyticsConsentCookie = 'kinnso-analytics-consent';
export const journeyConsentWithdrawalKey = 'kinnso.analytics.withdrawal-pending';
export const accountInvalidationEvent = 'kinnso:account-invalidated';
export const accountInvalidationChannel = 'kinnso-account-lifecycle';
export const journeyFenceFailureSignal = 'journey-fence-failed';
export const analyticsConsentMaxAge = 7 * 86400;
export const journeyTrackingKeys = [
  'kinnso.trip-intent.flow.v1', 'kinnso.trip-intent.trips.v1', 'kinnso.trip-intent.returns.v1',
] as const;

export function journeyMeasurementEnabled(env: Environment): boolean {
  const pilotRun = env.KINNSO_TRAVELLER_PILOT_RUN_ID;
  return env.KINNSO_JOURNEY_FLOW_ENABLED === 'true' && (typeof pilotRun !== 'string' || pilotRun.length === 0);
}

export function readConsent(value: string | null | undefined): boolean {
  return value === journeyConsentVersion + ':accepted';
}

export function readAggregateConsent(value: string | null | undefined): boolean {
  return value === 'v1:accepted' || readConsent(value);
}

export function clearJourneyTracking(storage: Pick<Storage, 'removeItem'>): void {
  for (const key of [...journeyTrackingKeys, accountGenerationKey]) {
    try { storage.removeItem(key); }
    catch { /* Attempt every removal even if storage fails. */ }
  }
}

// A generation is local to the consent grant and never sent to a server.
export const accountGenerationKey = 'kinnso.trip-intent.generation';
export function invalidateJourneyAccount(storage: Storage, granted: boolean): boolean {
  if (!granted) { clearJourneyTracking(storage); return true; }
  let rotated = false;
  try {
    // A local counter, independent of any identity. Rotate it even if another
    // tab is just about to persist the very first Plan click for this grant.
    const current = Number(storage.getItem(accountGenerationKey)) || 0;
    const next = String(current + 1);
    storage.setItem(accountGenerationKey, next);
    rotated = storage.getItem(accountGenerationKey) === next;
  } catch { /* A quota or unavailable storage cannot confirm the fence. */ }
  for (const key of journeyTrackingKeys) {
    try { storage.removeItem(key); } catch { /* Continue invalidating the other bindings. */ }
  }
  return rotated;
}
