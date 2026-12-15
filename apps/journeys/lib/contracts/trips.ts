export type SourceCredit = {
  guideId: string; guideVersion: number; creatorId: string | null;
  creatorName: string; canonicalUrl: string | null; withdrawn: boolean;
};
export type TripStop = {
  id: string; placeId: string | null; title: string; position: number;
  travellerNote: string; sourceDescription?:string; startMinuteOfDay: number | null; durationMinutes: number | null;
  source: SourceCredit | null;
};
export type TripDay = { id: string; offset: number; title: string; stops: TripStop[] };
export type MediaRef = { id: string; ownerId: string; visibility: 'private'; state: 'pending' | 'ready' | 'failed';stopId?:string|null };
export type TripSnapshot = {
  createdAt?: string;
  id: string; title: string; destinationId: string | null; timezone: string;
  startDate: string | null; status: 'planning' | 'active' | 'archived'; revision: number;
  days: TripDay[]; media: MediaRef[];
  pendingPhotos?:{name:string;mime:string|null;size:number|null}[];
  overrides?:{stopId:string;code:string;reason:string}[];
};
export type StopInput = Pick<TripStop, 'placeId' | 'title' | 'travellerNote' | 'startMinuteOfDay' | 'durationMinutes'>;
export type TripCommand =
  | { type: 'patchTrip'; patch: Partial<Pick<TripSnapshot, 'title' | 'destinationId' | 'timezone' | 'startDate' | 'status'>> }
  | { type: 'addDay'; id: string; offset: number; title: string }
  | { type: 'updateDay'; id: string; patch: { offset?: number; title?: string } }
  | { type: 'removeDay'; id: string }
  | { type: 'addStop'; id: string; dayId: string; position: number; input: StopInput }
  | { type: 'updateStop'; id: string; patch: Partial<StopInput> }
  | { type: 'moveStop'; id: string; dayId: string; position: number }
  | { type: 'removeStop'; id: string }
  | { type: 'overrideWarning'; id: string; code:string; reason:string }
  | { type: 'attachMedia'; mediaId: string; stopId: string | null }
  | { type: 'detachMedia'; mediaId: string };
export type PublicStop = Pick<TripStop, 'id' | 'placeId' | 'title' | 'position' | 'startMinuteOfDay' | 'durationMinutes'> & {
  description: string; source: SourceCredit | null;
};
export type PublicDay = { id: string; offset: number; title: string; stops: PublicStop[] };
export type GuideSummary = { kind: 'summary'; id: string; title: string; summary: string; destinationId: string | null };
import type {FieldDirections} from '../walks/field-directions';
export type GuideStop = PublicStop & { walkStopId?: string; walkOriginVersion?: number };
export type GuideSnapshot = {
  kind: 'itinerary'; id: string; version: number; title: string; destinationId: string | null; publishedAt: string;
  creator: { id: string; name: string; handle: string | null }; days: (Omit<PublicDay, 'stops'> & { stops: GuideStop[]; fieldDirections?:FieldDirections })[];
};
export type PublicTripProjection = { title: string; days: PublicDay[]; approvedMediaIds: string[] };

import type {DistrictDay} from '../walks/district-day.ts';
/** The reviewed connecting leg between two published walks. Every field is the
 *  creator's own human-readable observation, not a computed route. The shape is
 *  the publication reader's; the trip only stores what was adopted. */
export type DistrictConnection = DistrictDay['connection'];
/** Provenance of a trip saved from the live district-day edition. The two stop
 *  ids are occurrence identities, not positions: reorder and delete renumber
 *  positions but never these UUIDs. */
export type TripDistrictDay = {
  editionId: string; market: string; connection: DistrictConnection;
  firstGuideId: string; secondGuideId: string;
  firstPublicationId: string; secondPublicationId: string;
  afterStopId: string; beforeStopId: string;
};
const districtText = (value: unknown) => typeof value === 'string' && value.trim() !== '' ? value : null;
const districtUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const districtId = (value: unknown) => {
  const text = districtText(value);
  return text && districtUuid.test(text) ? text.toLowerCase() : null;
};
/** Fail closed on a malformed connector: the editor either renders a complete,
 *  reviewed leg or renders nothing. */
export function parseDistrictConnection(value: unknown): DistrictConnection | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const from = districtText(row.from), to = districtText(row.to), directions = districtText(row.directions);
  const arrival = districtText(row.arrival), access = districtText(row.access), checkedOn = districtText(row.checkedOn);
  const minutes = typeof row.minutes === 'number' && Number.isInteger(row.minutes) && row.minutes > 0 && row.minutes <= 999
    ? row.minutes : null;
  if (!from || !to || !directions || !arrival || !access || !checkedOn || minutes === null) return null;
  return { from, to, minutes, directions, arrival, access, checkedOn };
}
/** Index of the occurrence the connector follows, or -1. `stops` is the whole
 *  trip flattened in travel order (day offset, then day position), so the answer
 *  is correct after reorder, after deletion and across added days. The connector
 *  is only placed when its two boundary occurrences are still consecutive. */
export function districtConnectionSlot(
  stops: readonly {id:string}[], afterStopId:string, beforeStopId:string
): number {
  for (let index = 0; index < stops.length - 1; index += 1)
    if (stops[index].id === afterStopId && stops[index + 1].id === beforeStopId) return index;
  return -1;
}
/** Shape a reader result without trusting it: null when the payload is not a
 *  complete district day. */
export function parseTripDistrictDay(value: unknown): TripDistrictDay | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const connection = parseDistrictConnection(row.connection);
  const editionId = districtId(row.editionId), market = districtText(row.market);
  const firstGuideId = districtId(row.firstGuideId), secondGuideId = districtId(row.secondGuideId);
  const firstPublicationId = districtId(row.firstPublicationId), secondPublicationId = districtId(row.secondPublicationId);
  const afterStopId = districtId(row.afterStopId), beforeStopId = districtId(row.beforeStopId);
  if (!connection || !editionId || !market || !firstGuideId || !secondGuideId) return null;
  if (!firstPublicationId || !secondPublicationId || !afterStopId || !beforeStopId) return null;
  if (afterStopId === beforeStopId) return null;
  return { editionId, market, connection, firstGuideId, secondGuideId,
    firstPublicationId, secondPublicationId, afterStopId, beforeStopId };
}
