import {maxWorldCities} from '../places/world-types.ts';
import {sources, type Source} from '../discovery-metrics/contracts.ts';
import {publicLanguages, type PublicLanguage} from '../seo/public-language.ts';
import {uuid} from '../telemetry/events.ts';
import {JOURNEY_STAGES, TRIP_INTENT_SURFACES, type JourneyStage, type TripIntentSurface} from './contracts.ts';

export type JourneyFlowReportDays = 7 | 28;
type StageCount = {stage: JourneyStage; flows: number};
type GuideCount = {guideId: string; opens: number; bookmarks: number; bookingRequests: number};
export type JourneyFlowReport = {
  from: string;
  to: string;
  cohortComplete: boolean;
  stages: StageCount[];
  bySource: (StageCount & {source: Source})[];
  bySurface: (StageCount & {surface: TripIntentSurface})[];
  byLocale: (StageCount & {locale: PublicLanguage})[];
  byContent: (StageCount & {surface: TripIntentSurface; locale: PublicLanguage; content: string})[];
  byCity: (StageCount & {cityId:string})[];
  shelves: {cityId:string; locale:PublicLanguage; observations:number; empty:number}[];
  bookingRequests: number;
  topGuides: GuideCount[];
};

const dayMs = 86_400_000;
const rankingLimit = 30;

export function isJourneyReportDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value;
}

function exactRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function member<T extends string>(allowed: readonly T[], value: unknown): value is T {
  return allowed.some(item => item === value);
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function uniqueRows<T>(value: unknown, limit: number, parse: (row: unknown) => T | null, key: (row: T) => string): T[] | null {
  if (!Array.isArray(value) || value.length > limit) return null;
  const rows = new Map<string, T>();
  for (const item of value) {
    const row = parse(item);
    if (!row || rows.has(key(row))) return null;
    rows.set(key(row), row);
  }
  return [...rows.values()];
}

const stageKeys = ['stage','flows'];
const stageKey = (row: StageCount) => row.stage;
const ranks = JOURNEY_STAGES.length;

function stageCount(row: Record<string, unknown>): StageCount | null {
  return member(JOURNEY_STAGES,row.stage) && count(row.flows) ? {stage:row.stage,flows:row.flows} : null;
}

function dimensionRows<K extends string,V extends string>(value: unknown, field: K, allowed: readonly V[]) {
  return uniqueRows(value, allowed.length * ranks, item => {
    if (!exactRecord(item,[...stageKeys,field]) || !member(allowed,item[field])) return null;
    const stage = stageCount(item);
    if (!stage || stage.flows === 0) return null;
    return {...stage,[field]:item[field]} as StageCount & Record<K,V>;
  }, row => row.stage + '|' + row[field]);
}

function withinStageTotals(totals: ReadonlyMap<JourneyStage, number>, rows: readonly StageCount[]): boolean {
  const remaining = new Map(totals);
  for (const {stage,flows} of rows) {
    const available = remaining.get(stage) ?? 0;
    if (flows > available) return false;
    remaining.set(stage,available - flows);
  }
  return true;
}

const qid = /^Q[1-9][0-9]{0,10}$/;
const answerSlug = /^[a-z][a-z0-9_-]{0,115}$/;
const privateToken = /[0-9a-f]{64}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/;

export function parseJourneyFlowReport(value: unknown): JourneyFlowReport | null {
  if (!exactRecord(value,['from','to','cohortComplete','stages','bySource','bySurface','byLocale','byContent','byCity','shelves','bookingRequests','topGuides'])) return null;
  const {from,to,cohortComplete} = value;
  if (!isJourneyReportDay(from) || !isJourneyReportDay(to) || typeof cohortComplete !== 'boolean' ||
      Date.parse(to) - Date.parse(from) !== (cohortComplete ? 14 : 28) * dayMs) return null;

  const stages = uniqueRows(value.stages, ranks,
    item => exactRecord(item,stageKeys) ? stageCount(item) : null, stageKey);
  const bySource = dimensionRows(value.bySource,'source',sources);
  const bySurface = dimensionRows(value.bySurface,'surface',TRIP_INTENT_SURFACES);
  const byLocale = dimensionRows(value.byLocale,'locale',publicLanguages);
  const byContent = uniqueRows(value.byContent, 2 * rankingLimit * ranks, item => {
    if (!exactRecord(item,[...stageKeys,'surface','locale','content'])) return null;
    const {surface,locale,content} = item;
    const stage = stageCount(item);
    if (!stage || stage.flows === 0 || !member(TRIP_INTENT_SURFACES,surface) || !member(publicLanguages,locale) ||
        typeof content !== 'string' || !(surface === 'answer' ? answerSlug.test(content) && !privateToken.test(content) : qid.test(content))) return null;
    return {...stage,surface,locale,content};
  }, row => [row.surface,row.locale,row.content,row.stage].join('|'));
  const byCity = uniqueRows(value.byCity, maxWorldCities * ranks, item => {
    if (!exactRecord(item,[...stageKeys,'cityId']) || typeof item.cityId !== 'string' || !qid.test(item.cityId)) return null;
    const stage = stageCount(item);
    return stage?.flows ? {...stage,cityId:item.cityId} : null;
  }, row => row.cityId + '|' + row.stage);
  const shelves = uniqueRows(value.shelves, maxWorldCities * publicLanguages.length, item => {
    if (!exactRecord(item,['cityId','locale','observations','empty'])) return null;
    const {cityId,locale,observations,empty} = item;
    if (typeof cityId !== 'string' || !qid.test(cityId) || !member(publicLanguages,locale) ||
        !count(observations) || !observations || !count(empty) || empty > observations) return null;
    return {cityId,locale,observations,empty};
  }, row => row.cityId + '|' + row.locale);
  const topGuides = uniqueRows(value.topGuides, rankingLimit, item => {
    if (!exactRecord(item,['guideId','opens','bookmarks','bookingRequests'])) return null;
    const {guideId,opens,bookmarks,bookingRequests} = item;
    if (typeof guideId !== 'string' || !uuid.test(guideId) || !count(opens) || !count(bookmarks) || !count(bookingRequests) ||
        !(opens || bookmarks || bookingRequests)) return null;
    return {guideId:guideId.toLowerCase(),opens,bookmarks,bookingRequests};
  }, row => row.guideId);

  if (!stages || stages.length !== ranks || !bySource || !bySurface || !byLocale || !byContent || !topGuides) return null;
  if (!byCity || new Set(byCity.map(row=>row.cityId)).size > maxWorldCities || !shelves || !count(value.bookingRequests)) return null;
  const requests = value.bookingRequests;
  const cities = new Set<string>();
  const otherContent = new Set<string>();
  for (const {surface,locale,content} of byContent) {
    const group = surface === 'city' ? cities : otherContent;
    group.add([surface,locale,content].join('|'));
    if (group.size > rankingLimit) return null;
  }

  const totals = new Map(stages.map(row => [row.stage,row.flows]));
  if (![bySource,bySurface,byLocale,byContent,byCity].every(rows => withinStageTotals(totals,rows))) return null;
  const interested = totals.get('booking_interest') ?? 0;
  if (requests < interested || (!interested && requests) || (!cohortComplete && requests !== interested) ||
      topGuides.reduce((sum,row)=>sum+row.bookingRequests,0) > requests) return null;
  // One flow may interact with multiple guides. The stage total bounds each guide's counts.
  if (topGuides.some(({opens,bookmarks}) =>
    opens > (totals.get('matched_guide_opened') ?? 0) ||
    bookmarks > (totals.get('matched_guide_bookmarked') ?? 0))) return null;
  return {from,to,cohortComplete,stages,bySource,bySurface,byLocale,byContent,byCity,shelves,bookingRequests:requests,topGuides};
}

export const journeyRateBase = {
  plan_started: null,
  planner_opened: 'plan_started',
  device_trip_saved: 'planner_opened',
  account_trip_saved: 'planner_opened',
  matched_guide_opened: 'planner_opened',
  matched_guide_bookmarked: 'matched_guide_opened',
  trip_returned: 'account_trip_saved',
  booking_interest: 'matched_guide_opened',
} satisfies Record<JourneyStage, JourneyStage | null>;

export function journeyFlowRates(report: JourneyFlowReport): Record<JourneyStage, number | null> {
  const counts = new Map(report.stages.map(({stage,flows}) => [stage,flows]));
  return Object.fromEntries(JOURNEY_STAGES.map(stage => {
    const base = journeyRateBase[stage];
    const denominator = base ? counts.get(base) ?? 0 : 0;
    const numerator = counts.get(stage) ?? 0;
    return [stage, report.cohortComplete && denominator > 0 && numerator <= denominator ? numerator / denominator : null];
  })) as Record<JourneyStage, number | null>;
}

export function journeyFlowWindowMatches(report: JourneyFlowReport, days: JourneyFlowReportDays, day?: string) {
  return report.cohortComplete === (days === 7) && (day === undefined || report.to === day);
}

export async function getJourneyFlowReport(
  days: JourneyFlowReportDays, day?: string, request: typeof fetch = fetch,
): Promise<JourneyFlowReport | null> {
  if ((days !== 7 && days !== 28) || (day !== undefined && !isJourneyReportDay(day))) return null;
  const query = new URLSearchParams({days:String(days)});
  if (day !== undefined) query.set('day',day);
  try {
    const response = await request('/api/ops/discovery/trip-intent?' + query, {
      cache:'no-store', credentials:'same-origin', mode:'same-origin', redirect:'error',
    });
    const body = response.ok ? await response.json() : null;
    const report = body?.ok === true ? parseJourneyFlowReport(body.data) : null;
    return report && journeyFlowWindowMatches(report,days,day) ? report : null;
  } catch { return null; }
}
