export const eventNames = [
  'landing', 'open_article', 'start_guide', 'plan_studio', 'booking_entry',
  'ai_crawl', 'ai_retrieval', 'search_crawl', 'mcp_init', 'mcp_list',
  'mcp_search', 'api_search', 'mcp_result', 'api_result',
] as const;
export const sources = [
  'google','bing','yahoo','baidu','duckduckgo','yandex','naver','chatgpt',
  'perplexity','claude','gemini','copilot','grok','deepseek','meta','openai',
  'anthropic','other_ai','unknown',
] as const;
export const surfaces = [
  'home','places','city','place','readings','guide','explore','connect',
  'robots','sitemap','guides','articles','catalog','starters',
] as const;
export const locales = ['en','zh-HK','zh-tw','zh-cn','ja','ko','th','none'] as const;
export const outcomes = ['ok','empty','partial','unavailable','invalid'] as const;
export type EventName = typeof eventNames[number];
export type Source = typeof sources[number];
export type Surface = typeof surfaces[number];
export type Locale = typeof locales[number];
export type Outcome = typeof outcomes[number];
export const starterSearchOutcomes: readonly Outcome[] = ['ok','empty','unavailable'];
export type DiscoveryEvent = {
  event: EventName; source: Source; surface: Surface; locale: Locale;
  outcome: Outcome; content: string;
};
export type DiscoveryReport = {
  days: number; from: string; to: string; started: string | null; timezone: 'Asia/Hong_Kong';
  rows: Array<Omit<DiscoveryEvent, 'content'> & {day:string; count:number}>;
  top: Array<Pick<DiscoveryEvent, 'event'|'surface'|'content'|'locale'> & {count:number;label?:string}>;
};
