import {prepareManualTripDraft} from '../studio/manual-trip.ts';
import type {GuestTrip} from '../trips/guest-drafts.ts';
import type {Walk} from './plans.ts';

const idPattern = /^[\w-]{1,80}$/;

/** One device copy per walk: a second save replaces the same record instead of adding another. */
export const walkTripCopyId = (walkId: string) => `walk-${walkId}`;
export const walkTripCopyOwner = (walkId: string) => `guest-walk-${walkId}`;

/**
 * A device-only copy of the walk's stop names. It carries no published source
 * identity or creator directions, so account import never claims authorship.
 */
export function walkTripCopy(walk: Walk): GuestTrip {
  if (!idPattern.test(walk.id) || !walk.title.trim() || walk.title.length > 200) throw new Error('WALK_TRIP_SOURCE');
  const stops = walk.stops.map(stop => stop.name.trim());
  if (stops.length !== 3 || stops.some(name => !name || name.length > 200)) throw new Error('WALK_TRIP_STOPS');
  return prepareManualTripDraft({
    title: walk.title.trim(),
    timezone: walk.locale === 'zh-tw' ? 'Asia/Taipei' : 'Asia/Hong_Kong',
    startDate: '',
    days: [{title: walk.locale === 'zh-tw' ? '第 1 天' : 'Day 1', stops}],
    note: '',
  }, {id: walkTripCopyId(walk.id), ownerId: walkTripCopyOwner(walk.id)});
}
