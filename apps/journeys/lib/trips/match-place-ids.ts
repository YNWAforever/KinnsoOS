import { uuid } from '../api/validation.ts';

export const MAX_GUIDE_MATCH_PLACE_IDS = 200;

export function parseGuideMatchPlaceIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_GUIDE_MATCH_PLACE_IDS) return null;
  const ids = new Set<string>();
  for (const id of value) {
    if (!uuid(id)) return null;
    ids.add(id.toLowerCase());
  }
  return [...ids].sort();
}

export function tripGuideMatchPlaceIds(trip: unknown): string[] {
  if (!trip || typeof trip !== 'object' || !('days' in trip) || !Array.isArray(trip.days)) return [];
  const ids = new Set<string>();
  for (const day of trip.days) {
    if (!Array.isArray(day?.stops)) return [];
    for (const stop of day.stops) {
      if (uuid(stop?.placeId)) ids.add(stop.placeId.toLowerCase());
      if (ids.size > MAX_GUIDE_MATCH_PLACE_IDS) return [];
    }
  }
  return [...ids].sort();
}
