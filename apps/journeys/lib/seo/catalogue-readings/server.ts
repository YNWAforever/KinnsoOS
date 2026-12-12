import sources from './source.json' with {type: 'json'};
import {publicLanguage, type PublicLanguage} from '../public-language.ts';
import {sourceText, translatedFields, type PublishedReadings} from './shared.ts';

export {readingOf, translatedFields} from './shared.ts';

type CatalogueKey = keyof typeof sources;
const index = new Map(Object.entries(sources).map(([key, text]) => [sourceText(text), key as CatalogueKey]));
const dictionaries = {
  en: () => import('./en.json', {with: {type: 'json'}}),
  'zh-HK': () => import('./zh-HK.json', {with: {type: 'json'}}),
  'zh-tw': () => import('./zh-tw.json', {with: {type: 'json'}}),
  'zh-cn': () => import('./zh-cn.json', {with: {type: 'json'}}),
  ja: () => import('./ja.json', {with: {type: 'json'}}),
  ko: () => import('./ko.json', {with: {type: 'json'}}),
  th: () => import('./th.json', {with: {type: 'json'}}),
} satisfies Record<PublicLanguage, () => Promise<{default: Record<CatalogueKey, string>}>>;

const catalogColumns = new Map([
  ['guide.title', 'title'], ['guide.summary', 'summary'],
  ['destination.title', 'city'], ['creator.title', 'creator_name'],
]);

// These exact source values may narrow a public guide query. Only its returned
// rows can become catalog cards or supply text to readingsFor.
export async function catalogFieldReadings(locale: PublicLanguage) {
  const {default: dictionary} = await dictionaries[locale]();
  const readings = [];
  for (const [source, key] of index) {
    const [entity, , field] = key.split('.');
    const column = catalogColumns.get(entity + '.' + field);
    if (column && dictionary[key] !== source) readings.push({column, source, reading: dictionary[key]});
  }
  return readings;
}

// The published query is authoritative. Select only exact texts that still
// appear in its result, so edits, withdrawals and other authors need no override.
export async function readingsFor(locale: string, publishedData: unknown): Promise<PublishedReadings> {
  const language = publicLanguage(locale);
  if (!language) return {};
  const keys = new Set<CatalogueKey>();
  function collect(value: unknown) {
    if (typeof value === 'string') {
      const key = index.get(sourceText(value));
      if (key) keys.add(key);
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(collect);
    }
  }
  collect(publishedData);
  if (!keys.size) return {};
  const {default: dictionary} = await dictionaries[language]();
  const readings: Record<string, string> = {};
  for (const key of keys) {
    const source = sourceText(sources[key]);
    if (dictionary[key] !== source) readings[source] = dictionary[key];
  }
  return readings;
}

export async function localizedMetadataFields<T extends object>(locale: string, record: T, keys: readonly (keyof T)[]): Promise<T> {
  const readings = await readingsFor(locale, keys.map(key => record[key]));
  return translatedFields(record, keys, readings);
}
