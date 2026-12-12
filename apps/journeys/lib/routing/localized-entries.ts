import {publicLanguage, type PublicLanguage} from '../seo/public-language.ts';

export const discoveryPaths = ['', 'explore', 'creators', 'merchants'] as const;
export const informationPaths = ['about', 'contact', 'agent', 'for-creators', 'for-business', 'legal/creator-terms'] as const;
export type DiscoveryPath = typeof discoveryPaths[number];
export type InformationPath = typeof informationPaths[number];
export type LocalizedEntryPath = DiscoveryPath | InformationPath;
export type PublicEntryQuery = Record<string, string | string[] | undefined>;
export type AdditionalPublicLanguage = Exclude<PublicLanguage, 'en' | 'zh-HK'>;

export function additionalPublicLanguage(value: string): AdditionalPublicLanguage | null {
  const language = publicLanguage(value);
  return language === 'en' || language === 'zh-HK' ? null : language;
}

export function isDiscoveryPath(path: string): path is DiscoveryPath {
  return (discoveryPaths as readonly string[]).includes(path);
}

export function localizedEntryPath(path: string): LocalizedEntryPath | null {
  if (isDiscoveryPath(path)) return path;
  return informationPaths.find(entry => entry === path) ?? null;
}

export function localizedEntryHref(locale: PublicLanguage, path: LocalizedEntryPath): string {
  return '/' + locale + (path ? '/' + path : '');
}

// Only public discovery filters follow the visitor across languages.
export function publicFilterSuffix(path: LocalizedEntryPath, query: PublicEntryQuery): string {
  if (path !== 'explore' && path !== 'creators' && path !== 'merchants') return '';
  const filters = new URLSearchParams();
  const keys = path === 'explore' ? ['q','city','destination','sort','page'] : ['q','page'];
  for (const key of keys) {
    const value = query[key];
    if (typeof value === 'string' && value && value.length <= 200) filters.set(key, value);
  }
  return filters.size ? '?' + filters : '';
}
