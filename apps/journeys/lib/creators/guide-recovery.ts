import { uuid } from '../api/validation.ts';
import { sameValue } from '../studio/contracts.ts';
import type { DraftPayload, GuideDraft } from './contracts';

export type GuideRecovery = {
  guideId: string;
  revision: number;
  payload: DraftPayload;
  pendingSave?: { requestId: string; payload: DraftPayload };
};

type StoragePort = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const key = (actor: string, target: string) => 'kinnso.creator.unsynced.v1.' + actor + '.' + target;

function validPayload(value: DraftPayload) {
  if (!value || typeof value.title !== 'string' || typeof value.city !== 'string' || typeof value.summary !== 'string' ||
      (value.destinationSlug !== undefined && typeof value.destinationSlug !== 'string')) return false;
  const days = value.content?.days;
  return Array.isArray(days) && days.length <= 30 && days.every(day => {
    if (!Number.isInteger(day?.offset) || typeof day.title !== 'string' || !Array.isArray(day.stops)) return false;
    const field = day.fieldDirections;
    if (field !== undefined && (days.length !== 1 || day.stops.length !== 3 || typeof field?.meeting !== 'string' ||
        typeof field.checkedOn !== 'string' || !Array.isArray(field.legs) || field.legs.length !== 2 ||
        !field.legs.every(leg => uuid(leg?.from) && uuid(leg.to) && typeof leg.arrival === 'string' &&
          typeof leg.directions === 'string' && typeof leg.accessNote === 'string' &&
          ['observed', 'barrier', 'unchecked'].includes(leg.access) && (leg.minutes === null || Number.isFinite(leg.minutes))))) return false;
    return day.stops.length <= 50 && day.stops.every(stop =>
      typeof stop?.title === 'string' && typeof stop.description === 'string' && !('studioBlockId' in stop) &&
      (stop.walkStopId === undefined || uuid(stop.walkStopId)) && (stop.placeId === null || uuid(stop.placeId)) &&
      (stop.startMinuteOfDay === null || (Number.isInteger(stop.startMinuteOfDay) && stop.startMinuteOfDay >= 0 && stop.startMinuteOfDay <= 1439)) &&
      (stop.durationMinutes === null || Number.isFinite(stop.durationMinutes)));
  });
}

/** A short-lived, same-tab manual form. No Studio source material or public
 * actions are stored. The editor requires a fresh owner read before restore. */
export function rememberGuide(storage: StoragePort, actor: string, target: string, draft: GuideRecovery) {
  if (!uuid(actor) || !uuid(draft.guideId) || (target !== 'new' && target !== draft.guideId)) return;
  const raw = JSON.stringify({ actor, draft, savedAt: Date.now() });
  if (raw.length <= 1_048_576) storage.setItem(key(actor, target), raw);
}

export function readGuideRecovery(storage: StoragePort, actor: string, target: string): GuideRecovery | null {
  try {
    const raw = storage.getItem(key(actor, target));
    if (!raw || raw.length > 1_048_576 || !uuid(actor)) return null;
    const record = JSON.parse(raw);
    const draft = record?.draft as GuideRecovery;
    if (record.actor !== actor || !uuid(draft?.guideId) || (target !== 'new' && target !== draft.guideId) ||
        !Number.isSafeInteger(record.savedAt) || record.savedAt > Date.now() || Date.now() - record.savedAt > 86_400_000 ||
        !Number.isSafeInteger(draft.revision) || draft.revision < 0 || !validPayload(draft.payload) ||
        (draft.pendingSave && (!uuid(draft.pendingSave.requestId) || !validPayload(draft.pendingSave.payload)))) return null;
    return draft;
  } catch { return null; }
}

export function forgetGuide(storage: StoragePort, actor: string, target: string) {
  storage.removeItem(key(actor, target));
}

export function withoutEditorIds(payload: DraftPayload): DraftPayload {
  return { ...payload, content: { days: payload.content.days.map(day => ({
    ...day, stops: day.stops.map(stop => {
      const row = { ...stop };
      delete row.walkStopId;
      return row;
    }),
  })) } };
}

/** Never infer equality from a title, status or version alone. Unkeyed
 * records have temporary client IDs until the first migrated save. */
export function sameAuthoredDraft(local: DraftPayload, stored: GuideDraft, ignoreDestination = false) {
  if (!stored?.payload?.content?.days) return false;
  const { destinationSlug, ...authored } = local;
  const { destinationSlug: embedded, ...payload } = stored.payload;
  if (!ignoreDestination && (destinationSlug || null) !== (stored.destinationSlug ?? embedded ?? null)) return false;
  const expected = { ...authored, content: { days: authored.content.days.map((day, i) => ({
    ...day, stops: day.stops.map((stop, j) => {
      const row = { ...stop };
      if (!payload.content.days[i]?.stops[j]?.walkStopId) delete row.walkStopId;
      return row;
    }),
  })) } };
  return sameValue(expected, payload);
}
