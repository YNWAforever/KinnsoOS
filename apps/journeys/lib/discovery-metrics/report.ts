import {
  eventNames, locales, outcomes, sources, surfaces, starterSearchOutcomes,
  type DiscoveryReport, type Locale, type Source, type Surface,
} from './contracts.ts';
import {PUBLIC_ORIGIN} from '../seo/migration-policy.ts';
import {authoredLanguage} from '../seo/public-language.ts';

export const windows = [7, 28, 90] as const;
export type Days = typeof windows[number];
export type Language = 'en' | 'zh-HK';
type Result = DiscoveryReport['top'][number];

export function parseWindow(value: string) {
  return windows.find(days => String(days) === value) ?? null;
}

// RPC dates are already Hong Kong calendar days. Never convert them to the viewer's timezone.
const dayMs = 86_400_000;
function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function resultPath({event, surface, content, locale}: Result) {
  if (!member(locales, locale) || locale === 'none' || typeof content !== 'string') return null;
  const returned = event === 'mcp_result' || event === 'api_result';
  if (returned && surface === 'articles') {
    if (!/^(destinations|dining|shopping)\/[A-Za-z0-9][A-Za-z0-9_-]{0,115}$/.test(content)) return null;
    return PUBLIC_ORIGIN + '/' + authoredLanguage(locale) + '/articles/' + content;
  }
  if (!/^q[1-9][0-9]{0,10}$/.test(content)) return null;
  const places = '/' + locale + '/places/';
  if (returned) return surface === 'places' ? places + content : null;
  if (!/^(landing|open_article|start_guide|plan_studio|booking_entry|ai_crawl|ai_retrieval|search_crawl)$/.test(event)) return null;
  if (surface === 'city') return places + 'cities/' + content;
  return surface === 'place' ? places + content : null;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function member<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && values.some(item => item === value);
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

// Project the RPC response field by field. Extra backend fields must never cross the API boundary.
export function parseReport(value: unknown, days: Days, origin: 'rpc' | 'api' = 'rpc'): DiscoveryReport | null {
  if (!object(value)) return null;
  const {from, to, started, timezone} = value;
  if (value.days !== days || !windows.includes(days) || timezone !== 'Asia/Hong_Kong' ||
      !isDate(from) || !isDate(to) || Date.parse(to) - Date.parse(from) !== (days - 1) * dayMs ||
      (started !== null && (!isDate(started) || started > to)) ||
      !Array.isArray(value.rows) || !Array.isArray(value.top) ||
      (!started && (value.rows.length || value.top.length))) return null;

  const rows: DiscoveryReport['rows'] = [];
  let total = 0;
  for (const item of value.rows) {
    if (!object(item)) return null;
    const {day, event, source, surface, locale, outcome, count} = item;
    if (!isDate(day) || day < from || day > to || !started || day < started ||
        !member(eventNames, event) || !member(sources, source) || !member(surfaces, surface) ||
        !member(locales, locale) || !member(outcomes, outcome) || !positive(count)) return null;
    const search = event === 'api_search' || event === 'mcp_search';
    if (search ? !['places', 'articles', 'guides', 'starters'].includes(surface) || locale === 'none' : outcome !== 'ok') return null;
    if (surface === 'starters' && (!search || !starterSearchOutcomes.includes(outcome) ||
        ('content' in item && item.content !== ''))) return null;
    if ((event === 'mcp_init' || event === 'mcp_list') && (surface !== 'catalog' || locale !== 'none')) return null;
    if ((event === 'api_result' || event === 'mcp_result') && surface !== 'articles' && surface !== 'places') return null;
    total += count;
    if (!Number.isSafeInteger(total)) return null;
    rows.push({day, event, source, surface, locale, outcome, count});
  }
  const top: Result[] = [];
  const sizes = new Map<string, number>();
  for (const item of value.top) {
    if (!object(item)) return null;
    const {event, surface, content, locale, count, label} = item;
    if (!member(eventNames, event) || !member(surfaces, surface) || !member(locales, locale) ||
        typeof content !== 'string' || !positive(count)) return null;
    const entry: Result = {event, surface, content, locale, count};
    const size = (sizes.get(event) ?? 0) + 1;
    if (size > 30 || !resultPath(entry)) return null;
    sizes.set(event, size);
    // Labels are added after RPC validation, exclusively by the private API.
    if (origin === 'api' && surface !== 'articles' && typeof label === 'string' &&
        label.length <= 200 && label.trim() && !/[\p{Cc}<>]/u.test(label)) entry.label = label;
    top.push(entry);
  }
  return {days, from, to, started, timezone, rows, top};
}

const activity = () => ({landings: 0, bots: 0, searches: 0, actions: 0});
const searches = () => ({total: 0, ok: 0, empty: 0, partial: 0, unavailable: 0, invalid: 0});
const provider = () => ({mcp_search: 0, api_search: 0, landing: 0, search_crawl: 0, ai_crawl: 0, ai_retrieval: 0});
const engines = new Set<Source>(['google', 'bing', 'yahoo', 'baidu', 'duckduckgo', 'yandex', 'naver']);
export const isEngine = (source: Source) => engines.has(source);

function bucket<K, V>(map: Map<K, V>, key: K, create: () => V) {
  if (!map.has(key)) map.set(key, create());
  return map.get(key)!;
}

export function summarize({from, to, started, rows}: DiscoveryReport) {
  const days = new Map<string, ReturnType<typeof activity>>();
  if (started) {
    for (let time = Date.parse(started > from ? started : from); time <= Date.parse(to); time += dayMs) {
      days.set(new Date(time).toISOString().slice(0, 10), activity());
    }
  }
  const providers = new Map<Source, ReturnType<typeof provider>>();
  const locales = new Map<Locale, ReturnType<typeof activity>>();
  const tools = new Map<Surface, ReturnType<typeof searches>>();
  const actions = {open_article: 0, start_guide: 0, plan_studio: 0, booking_entry: 0};
  const totals = activity(), mcp = searches(), api = searches();
  let init = 0, list = 0, searchReferrals = 0, aiReferrals = 0;
  for (const {day, event, surface, source, locale, outcome, count} of rows) {
    let metric: keyof typeof totals;
    switch (event) {
      case 'mcp_result': case 'api_result': continue;
      case 'mcp_init': init += count; continue;
      case 'mcp_list': list += count; continue;
      case 'api_search': case 'mcp_search':
        metric = 'searches';
        bucket(providers, source, provider)[event] += count;
        for (const tally of [event === 'mcp_search' ? mcp : api, bucket(tools, surface, searches)]) {
          tally.total += count;
          tally[outcome] += count;
        }
        break;
      case 'landing': case 'search_crawl': case 'ai_crawl': case 'ai_retrieval':
        metric = event === 'landing' ? 'landings' : 'bots';
        bucket(providers, source, provider)[event] += count;
        if (event === 'landing') {
          if (isEngine(source)) searchReferrals += count;
          else if (source !== 'unknown') aiReferrals += count;
        }
        break;
      default:
        metric = 'actions';
        actions[event] += count;
    }
    totals[metric] += count;
    days.get(day)![metric] += count;
    bucket(locales, locale, activity)[metric] += count;
  }
  const daily = Array.from(days, ([day, counts]) => ({day, ...counts}));
  return {daily, totals, searchReferrals, aiReferrals, providers, actions, locales, tools, mcp, api, init, list};
}
