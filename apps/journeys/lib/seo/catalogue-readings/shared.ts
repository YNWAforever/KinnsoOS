export type PublishedReadings = Readonly<Record<string, string>>;

export function sourceText(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

export function readingOf(value: string, readings: PublishedReadings): string {
  const key = sourceText(value);
  return Object.hasOwn(readings, key) ? readings[key] : value;
}

export function translatedFields<T extends object>(record: T, keys: readonly (keyof T)[], readings: PublishedReadings): T {
  const fields = keys.flatMap(key => {
    const value = record[key];
    return typeof value === 'string' ? [[key, readingOf(value, readings)]] : [];
  });
  return {...record, ...Object.fromEntries(fields)};
}
