import { agentJson, isAllowedAgentOrigin } from '../../../lib/agent-connect/protocol';
import { parseCatalogUrl, publicCatalogSearch } from '../../../lib/agent-connect/public-catalog';
import { observeTool } from '../../../lib/discovery-metrics/tools';

export async function GET(request: Request) {
  if (!isAllowedAgentOrigin(request, process.env)) {
    return agentJson({ error: { code: 'origin_forbidden', message: 'Origin is not allowed.' } }, 403);
  }

  let parsed: ReturnType<typeof parseCatalogUrl>;
  try {
    parsed = parseCatalogUrl(new URL(request.url));
  } catch (error) {
    if (error instanceof RangeError) {
      return agentJson({ error: { code: 'query_too_large', message: 'Catalogue query is too large.' } }, 414);
    }
    return agentJson({ error: { code: 'invalid_query', message: 'Invalid catalogue query.' } }, 400);
  }

  const result = await publicCatalogSearch(parsed.kind, parsed.query, process.env);
  const response = agentJson(result, result.status === 'unavailable' ? 503 : 200);
  if (request.method === 'GET') observeTool(request, { event: 'api_search', result });
  return response;
}
