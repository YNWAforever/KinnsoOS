import type { CatalogResult } from '../agent-connect/catalog.ts';
import { PUBLIC_ORIGIN } from '../seo/migration-policy.ts';
import { authoredLanguage } from '../seo/public-language.ts';
import type { DiscoveryEvent, Source } from './contracts.ts';
import { toolSource } from './sources.ts';

type Observation = 'mcp_init' | 'mcp_list' | { event: 'mcp_search' | 'api_search'; result: CatalogResult };

const agents = new Set<Source>([
  'chatgpt', 'perplexity', 'claude', 'gemini', 'copilot', 'grok', 'deepseek', 'meta', 'openai', 'anthropic', 'other_ai',
]);

// Editorial place references link to articles, so they cannot establish a
// Wikidata place exposure. Never fall back to an item ID or its destination.
function resultKey({ kind, locale }: CatalogResult, sourceUrl: string): string | undefined {
  if (typeof sourceUrl !== 'string') return;
  if (kind === 'places') {
    return /^https:\/\/www\.wikidata\.org\/wiki\/(Q[1-9][0-9]{0,10})$/.exec(sourceUrl)?.[1].toLowerCase();
  }
  if (kind === 'articles') {
    const prefix = PUBLIC_ORIGIN + '/' + authoredLanguage(locale) + '/articles/';
    if (!sourceUrl.startsWith(prefix)) return;
    const key = sourceUrl.slice(prefix.length);
    if (/^(destinations|dining|shopping)\/[A-Za-z0-9][A-Za-z0-9_-]{0,115}$/.test(key)) return key;
  }
}

function toolEvents(observation: Observation, source: Source): DiscoveryEvent[] {
  if (typeof observation === 'string') {
    return [{ event: observation, source, surface: 'catalog', locale: 'none', outcome: 'ok', content: '' }];
  }

  const { event, result } = observation;
  const { kind: surface, locale, status, items } = result;
  const outcome = status === 'ready' ? (items.length ? 'ok' : 'empty') : status;
  const events: DiscoveryEvent[] = [{ event, source, surface, locale, outcome, content: '' }];
  if (surface === 'guides' || surface === 'starters' || status === 'unavailable') return events;

  const seen = new Set<string>();
  for (const { sourceUrl } of items) {
    const content = resultKey(result, sourceUrl);
    if (!content || seen.has(content)) continue;
    seen.add(content);
    events.push({
      event: event === 'api_search' ? 'api_result' : 'mcp_result',
      source, surface, locale, outcome: 'ok', content,
    });
    if (seen.size === 10) break;
  }
  return events;
}

export function observeTool(request: Request, observation: Observation): void {
  if (process.env.KINNSO_DISCOVERY_METRICS_ENABLED !== 'true') return;
  try {
    // Webpack resolves this literal server dependency. Plain Node test bundles
    // can inject it without pulling in Next. Register after() before returning.
    const { observeDiscovery } = module.require('./observe.server') as typeof import('./observe.server');
    const source = toolSource(request);
    const events = toolEvents(observation, agents.has(source) ? source : 'unknown');
    void Promise.resolve(observeDiscovery(request, events)).catch(() => {});
  } catch {
    // Optional measurement must never affect the public catalog response.
  }
}
