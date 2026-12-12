import { backendTarget, type Environment } from '../contracts/capabilities.ts';
import { readingOf, readingsFor } from './catalogue-readings/server.ts';
import { readDestinationListing, type PublicDestination } from './public-destinations.ts';
import { projectPublicGuideCard, readActiveCreatorIds } from './public-guides.ts';
import { readPublicRows } from './public-http.ts';
import type { PublicLanguage } from './public-language.ts';
import { normalizePlannerText, type PlannerCatalogue } from './localized-information-planner-match.ts';

// One published guide GET, one active-author GET, and at most two destination
// index GETs. The public page supplies the same small catalogue to any visitor.
const guideLimit = 36;
const destinationPages = 2;

async function destinationsForPlanner(env: Environment, transport: typeof fetch) {
  const items: PublicDestination[] = [];
  for (let page = 1; page <= destinationPages; page++) {
    const listing = await readDestinationListing(page, env, transport);
    items.push(...listing.items.filter(destination => destination.guideCount > 0));
    if (!listing.hasNext) break;
  }
  return items;
}

function excerpt(summary: string): string {
  const points = Array.from(summary);
  return points.length > 650 ? points.slice(0, 650).join('').trimEnd() + '…' : summary;
}

export async function readPublicPlannerCatalogue(
  locale: PublicLanguage, env: Environment, transport: typeof fetch = fetch,
): Promise<PlannerCatalogue> {
  const target = backendTarget(env);
  if (!target) return { available: false, guides: [] };
  try {
    const url = new URL('/rest/v1/guides', target.origin);
    url.search = new URLSearchParams({
      select: 'id,title,summary,city,cover_url,creator_handle,saves_count,published_at,creator_id',
      status: 'eq.published', order: 'published_at.desc.nullslast,id.asc', limit: String(guideLimit),
    }).toString();
    const rows = await readPublicRows(url, target.key, transport);
    if (rows.length > guideLimit) throw Error('planner_schema');
    const candidates = rows.map(row => {
      const guide = projectPublicGuideCard(row);
      const creatorId = (row as Record<string, unknown>).creator_id;
      if (typeof creatorId !== 'string') throw Error('planner_schema');
      return { guide, creatorId };
    }).filter(({ guide }) => !/\bsynthetic (?:network demo|pilot) route\b|合成示範|合成示范/iu.test([guide.city, guide.title, guide.summary].join(' ')));
    if (!candidates.length) return { available: true, guides: [] };

    const [active, destinations] = await Promise.all([
      readActiveCreatorIds(candidates.map(item => item.creatorId), target, transport),
      destinationsForPlanner(env, transport),
    ]);
    const visible = candidates.filter(item => active.has(item.creatorId)).map(item => item.guide);
    const readings = await readingsFor(locale, [visible, destinations]);
    const aliasesByCity = new Map<string, string[]>();
    for (const { name, slug, matchTerms } of destinations) {
      const names = [name, slug.replaceAll('-', ' '), ...matchTerms];
      const aliases = [...new Set(names.flatMap(term => [term, readingOf(term, readings)]))];
      for (const name of names) aliasesByCity.set(normalizePlannerText(name), aliases);
    }
    const seen = new Set<string>();
    const guides = visible.flatMap(guide => {
      if (seen.has(guide.id)) return [];
      seen.add(guide.id);
      const title = readingOf(guide.title, readings);
      const city = readingOf(guide.city, readings);
      const aliases = new Set([guide.city, city, ...(aliasesByCity.get(normalizePlannerText(guide.city)) ?? [])]);
      return [{
        id: guide.id, title, city, summary: excerpt(readingOf(guide.summary, readings)),
        aliases: [...aliases].filter(term => term.trim() && term.length <= 100).slice(0, 32),
        ...(title !== guide.title ? { originalTitle: guide.title } : {}),
      }];
    });
    return { available: true, guides };
  } catch {
    return { available: false, guides: [] };
  }
}