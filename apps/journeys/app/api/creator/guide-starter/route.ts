import {apiContext, failure, reply} from '../../../../lib/api/server';
import {parseGuideStarter, type GuideStarter} from '../../../../lib/creators/guide-starter';
import {resolveGuideStarter} from '../../../../lib/editorial/starters';

export async function GET(request: Request) {
  const ctx = await apiContext(request, 'creator');
  if (ctx.response) return ctx.response;
  if (!ctx.actor.roles.includes('creator')) return failure('FORBIDDEN', 403);
  const query = parseGuideStarter(new URL(request.url).searchParams);
  if (!query) return failure('INVALID', 400);

  try {
    const {key, locale} = query;
    const starter = await resolveGuideStarter(key, locale);
    if (!starter) return failure('NOT_FOUND', 404);

    const {title, url} = starter.article;
    const data: GuideStarter = {
      route: starter.route,
      article: {title, url},
      stops: starter.stops.map(({id, title, city}) => ({placeId: id, title, city})),
    };
    return reply({ok: true, data});
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
