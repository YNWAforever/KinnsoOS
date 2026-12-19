import type {StarterTripPreview} from './starter-trip.ts';
import {prepareManualTripDraft, type DeviceTripIdentity} from './manual-trip.ts';
import {guideContextFields, presentationLocaleFields, type GuestTrip} from '../trips/guest-drafts.ts';

function titleCounts(titles: string[]) {
  const counts = new Map<string, number>();
  for (const title of titles) {
    const key = title.trim();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export async function reviewStarterTripSave(preview: StarterTripPreview, input: {
  title: string; dayTitle: string; stops: string[]; note: string;
  timezone: string; startDate: string; identity: DeviceTripIdentity;
}, transport: typeof fetch = fetch): Promise<{ok: true; draft: GuestTrip} | {ok: false; code: "route_needs_review" | "unavailable" | "invalid"}> {
  let guideContext: unknown;
  try {
    const response = await transport('/api/starter-trip', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({starter: preview.key, lang: preview.locale, digest: preview.digest})
    });
    if (response.status === 409) return {ok: false, code: 'route_needs_review'};
    if (response.status === 400) return {ok: false, code: 'invalid'};
    const confirmation = response.status === 200 ? await response.json() : null;
    if (confirmation?.ok !== true) return {ok: false, code: 'unavailable'};
    guideContext = confirmation.guideContext;
  } catch {
    return {ok: false, code: 'unavailable'};
  }

  try {
    const draft = prepareManualTripDraft({
      ...guideContextFields(guideContext),
      title: input.title, timezone: input.timezone, startDate: input.startDate,
      days: [{title: input.dayTitle, stops: input.stops}],
      note: input.note ? preview.note+'\n\n'+input.note : preview.note
    }, input.identity);
    const reviewed = titleCounts(preview.stops.map(stop => stop.title));
    const submitted = titleCounts(input.stops);
    const places = new Map(preview.stops.map(stop => [stop.title.trim(), stop.placeId]));
    for (const stop of draft.days[0].stops) {
      const title = stop.title.trim();
      const placeId = places.get(title);
      if (placeId && reviewed.get(title) === 1 && submitted.get(title) === 1) {
        stop.placeId = placeId;
      }
    }
    return {ok: true, draft: {...draft, ...presentationLocaleFields(preview.locale)}};
  } catch {
    return {ok: false, code: 'invalid'};
  }
}
