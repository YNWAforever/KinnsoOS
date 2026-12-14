export const journeyConsentVersion = 'v2';
export const analyticsConsentCookie = 'kinnso-analytics-consent';
export const journeyConsentWithdrawalKey = 'kinnso.analytics.withdrawal-pending';
export const analyticsConsentMaxAge = 7 * 86400;
export const journeyTrackingKeys = [
  'kinnso.trip-intent.flow.v1', 'kinnso.trip-intent.trips.v1', 'kinnso.trip-intent.returns.v1',
] as const;

export function readConsent(value: string | null | undefined): boolean {
  return value === journeyConsentVersion + ':accepted';
}

export function readAggregateConsent(value: string | null | undefined): boolean {
  return value === 'v1:accepted' || readConsent(value);
}

export function clearJourneyTracking(storage: Pick<Storage, 'removeItem'>): void {
  for (const key of journeyTrackingKeys) {
    try { storage.removeItem(key); }
    catch { /* Attempt every removal even if storage fails. */ }
  }
}
