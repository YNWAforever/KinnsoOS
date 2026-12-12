import { localizedCatalog } from "../../../lib/catalog";
import {publicLanguage} from '../../../lib/seo/public-language';

export async function GET(request: Request) {
  const language = publicLanguage(request.headers.get('x-kinnso-catalog-language') ?? '');
  const display = await localizedCatalog(new URL(request.url).searchParams, process.env, language);
  return Response.json(display, {
    status: display.status === "ready" ? 200 : 503,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
