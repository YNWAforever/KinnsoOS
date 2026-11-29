import {apiContext, failure, reply} from '../../../../lib/api/server';
import {readPublicDestinationOptions} from '../../../../lib/seo/public-destinations';

/** Published destinations a creator can request for a destination walk. */
export async function GET(request: Request) {
  const ctx = await apiContext(request, 'creator');
  if (ctx.response) return ctx.response;
  try {
    return reply({ok: true, data: {destinations: await readPublicDestinationOptions(process.env)}});
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
