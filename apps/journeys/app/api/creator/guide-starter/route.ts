import {apiContext, failure, reply} from '../../../../lib/api/server';
import {parseGuideStarter, type GuideStarter} from '../../../../lib/creators/guide-starter';
import {resolveGuideStarter} from '../../../../lib/editorial/starters';
import {searchWorldPlaces} from '../../../../lib/places/world';

export async function GET(request: Request) {
  const ctx = await apiContext(request, 'creator');
  if (ctx.response) return ctx.response;
  if (!ctx.actor.roles.includes('creator')) return failure('FORBIDDEN', 403);
  const query = parseGuideStarter(new URL(request.url).searchParams);
  if (!query) return failure('INVALID', 400);

  try {
    const {key, locale} = query;
    const starter = await resolveGuideStarter(key, locale);
    if (!starter || starter.article.locale !== locale || !starter.route.trim() || starter.route.length > 200) return failure('NOT_FOUND', 404);
    const ids = [...starter.placeIds];
    const result = await searchWorldPlaces({locale, ids}, process.env);
    if (result.status !== 'ready') return failure('UNAVAILABLE', 503);
    // Exact ID search preserves curated order and omits inactive places.
    if (!ids.length || result.items.length !== ids.length ||
        result.items.some((p, i) => p.id !== ids[i] || !p.cityId || !starter.article.cityIds.includes(p.cityId) ||
          !p.title.trim() || p.title.length > 200))
      return failure('NOT_FOUND', 404);

    const {title, url} = starter.article;
    const data: GuideStarter = {
      route: starter.route,
      article: {title, url},
      stops: result.items.map(({id, title, city}) => ({placeId: id, title, city})),
    };
    return reply({ok: true, data});
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
