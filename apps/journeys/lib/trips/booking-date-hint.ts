import type { GuestTrip } from './guest-drafts.ts';
import { uuid } from '../api/validation.ts';

export type BookingDateRange = { startsOn: string; endsOn: string | null };
export const BOOKING_DATE_HINT_KEY = 'kinnso-booking-date-hint-v1';
export const BOOKING_DATE_HINT_TTL_MS = 30 * 60 * 1000;

type HintStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type BookingDateHint = BookingDateRange & { version: 1; guideId: string; expiresAt: number };

const DAY_MS = 24 * 60 * 60 * 1000;
const recordKeys = ['version', 'guideId', 'startsOn', 'endsOn', 'expiresAt'];

function dateOnly(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function dateTime(value: string): number {
  return Date.parse(value + 'T00:00:00.000Z');
}

function currentStartDate(startsOn: string, now: number): boolean {
  const today = new Date(now);
  return Number.isFinite(today.getTime()) && startsOn >= today.toISOString().slice(0, 10);
}

function validRange(startsOn: unknown, endsOn: unknown): boolean {
  if (!dateOnly(startsOn)) return false;
  if (endsOn === null) return true;
  if (!dateOnly(endsOn)) return false;
  const difference = dateTime(endsOn) - dateTime(startsOn);
  return difference >= 0 && difference <= 29 * DAY_MS;
}

export function savedTripDateRange(
  trip: Pick<GuestTrip, 'origin' | 'startDate' | 'days'>,
  now = Date.now(),
): BookingDateRange | null {
  const { origin, startDate, days } = trip;
  if (origin !== 'manual' || !dateOnly(startDate) || days.length < 1 || days.length > 30) return null;
  if (!currentStartDate(startDate, now)) return null;
  const endsOn = days.length === 1 ? null : new Date(dateTime(startDate) + (days.length - 1) * DAY_MS).toISOString().slice(0, 10);
  return validRange(startDate, endsOn) ? { startsOn: startDate, endsOn } : null;
}

function browserStorage(): HintStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function parseHint(raw: string | null): BookingDateHint | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== recordKeys.length ||
      !recordKeys.every(key => Object.hasOwn(value, key)) ||
      value.version !== 1 || !uuid(value.guideId) ||
      !validRange(value.startsOn, value.endsOn) || !Number.isInteger(value.expiresAt)) return null;
    return value;
  } catch {
    return null;
  }
}

export function writeBookingDateHint(
  guideId: string,
  dates: BookingDateRange,
  now = Date.now(),
  storage: HintStorage | null = browserStorage(),
): void {
  const expiresAt = now + BOOKING_DATE_HINT_TTL_MS;
  if (!uuid(guideId) || !validRange(dates.startsOn, dates.endsOn) || !Number.isInteger(expiresAt)) return;
  try {
    storage?.setItem(BOOKING_DATE_HINT_KEY, JSON.stringify({
      version: 1, guideId, startsOn: dates.startsOn, endsOn: dates.endsOn, expiresAt,
    }));
  } catch {
    try {
      storage?.removeItem(BOOKING_DATE_HINT_KEY);
    } catch {
      // Storage is optional and must never interrupt navigation.
    }
  }
}

export function readBookingDateHint(
  guideId: string,
  now = Date.now(),
  storage: HintStorage | null = browserStorage(),
): BookingDateRange | null {
  try {
    const hint = parseHint(storage?.getItem(BOOKING_DATE_HINT_KEY) ?? null);
    if (!hint || !(now < hint.expiresAt && hint.expiresAt <= now + BOOKING_DATE_HINT_TTL_MS) ||
      !currentStartDate(hint.startsOn, now)) {
      storage?.removeItem(BOOKING_DATE_HINT_KEY);
      return null;
    }
    if (hint.guideId !== guideId) return null;
    return { startsOn: hint.startsOn, endsOn: hint.endsOn };
  } catch {
    return null;
  }
}

export function clearBookingDateHint(
  guideId?: string,
  storage: HintStorage | null = browserStorage(),
): void {
  try {
    if (!storage) return;
    if (guideId !== undefined) {
      const hint = parseHint(storage.getItem(BOOKING_DATE_HINT_KEY));
      if (hint && hint.guideId !== guideId) return;
    }
    storage.removeItem(BOOKING_DATE_HINT_KEY);
  } catch {
    // Storage is optional and must never interrupt booking.
  }
}
