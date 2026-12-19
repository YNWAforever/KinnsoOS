import {createHash} from 'node:crypto';
import type {Environment} from '../contracts/capabilities.ts';
import {readStarterInventory} from '../editorial/starters.ts';
import {publicAccountLanguage, type PublicLanguage} from '../seo/public-language.ts';
import world from '../places/world-data.json' with {type: 'json'};
import {tripScheduleIssue} from '../trips/input-validation.ts';

export type StarterTripPreview = {
  key: string; locale: PublicLanguage; title: string; dayTitle: string; city: string; cityId: string;
  timezone: string;
  stops: {title: string; url: string; placeId: string}[]; directions: string[];
  articleTitle: string; articleUrl: string; note: string; digest: string; href: string;
};

export type StarterTripResult =
  | {status: 'ready'; preview: StarterTripPreview}
  | {status: 'absent'}
  | {status: 'unavailable'};

export function starterTripHref(key: string, locale: PublicLanguage): string {
  return '/'+publicAccountLanguage(locale)+'/workroom/plan?'+
    new URLSearchParams({starter: key, lang: locale});
}

export async function readStarterTrip(key: string, locale: PublicLanguage,
  env?: Environment, transport?: typeof fetch): Promise<StarterTripResult> {
  const inventory = await readStarterInventory(locale, {key}, env, transport);
  if (inventory.status === 'unavailable') return {status: 'unavailable'};
  const starter = inventory.items[0];
  const firstStop = starter?.stops[0];
  if (!firstStop?.cityId) return {status: 'absent'};

  const chinese = locale === 'zh-HK' || locale === 'zh-tw';
  const dayTitle = locale === 'ja' ? '1日目' : chinese ? '第 1 天' : 'Day 1';
  const source = locale === 'ja' ? '出典' : chinese ? '資料來源' : 'Source';
  const stops = starter.stops.map(({title, url, id}) => ({title, url, placeId: id}));
  const directions = [...starter.directions];
  const {title: articleTitle, url: articleUrl} = starter.article;
  const digest = createHash('sha256').update(JSON.stringify([
    key, locale, stops.map(stop => stop.title), directions, articleUrl, articleTitle
  ]), 'utf8').digest('hex');
  const cityTimezone = world.cities[firstStop.cityId as keyof typeof world.cities]?.timezone ?? '';
  const timezone = tripScheduleIssue(cityTimezone, null) === null ? cityTimezone : '';

  return {status: 'ready', preview: {
    key, locale, title: starter.route, dayTitle, city: firstStop.city, cityId: firstStop.cityId, timezone,
    stops, directions, articleTitle, articleUrl,
    note: source+': '+articleTitle+'\n'+articleUrl, digest, href: starterTripHref(key, locale)
  }};
}
