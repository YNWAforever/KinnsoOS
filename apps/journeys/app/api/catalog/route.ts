import { parseCatalogQuery, queryCatalog } from "../../../lib/catalog";
import {publicLanguage} from '../../../lib/seo/public-language';
import {readingsFor, translatedFields} from '../../../lib/seo/catalogue-readings/server';

export async function GET(request: Request) {
  const language = publicLanguage(request.headers.get('x-kinnso-catalog-language') ?? '');
  const result = await queryCatalog(
    parseCatalogQuery(new URL(request.url).searchParams),
    process.env,
    fetch,
    language,
  );
  const readings = language && result.status === 'ready' ? await readingsFor(language, result.items) : {};
  const display = result.status === 'ready' && Object.keys(readings).length ? {
    ...result,
    items: result.items.map(item => translatedFields(item, ['title', 'summary', 'city', 'creator'], readings)),
  } : result;
  return Response.json(display, {
    status: result.status === "ready" ? 200 : 503,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
