import type {PublicGuide} from '../public-guide';

export type PublishedReadings = Readonly<Record<string, string>>;

export function sourceText(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

export function readingOf(value: string, readings: PublishedReadings): string {
  const key = sourceText(value);
  return Object.hasOwn(readings, key) ? readings[key] : value;
}

// A translated city label or creator name does not translate the author's guide text.
export function guideHasTranslatedText(guide: PublicGuide, readings: PublishedReadings): boolean {
  const translated = (value: string | undefined) => !!value && readingOf(value, readings) !== value;
  if (translated(guide.title)) return true;
  if (guide.kind === 'summary') return translated(guide.summary);
  return translated(guide.publication?.summary) || guide.days.some(day => translated(day.title) ||
    day.stops.some(stop => translated(stop.title) || translated(stop.description)));
}

export function translatedFields<T extends object>(record: T, keys: readonly (keyof T)[], readings: PublishedReadings): T {
  const fields = keys.flatMap(key => {
    const value = record[key];
    return typeof value === 'string' ? [[key, readingOf(value, readings)]] : [];
  });
  return {...record, ...Object.fromEntries(fields)};
}
