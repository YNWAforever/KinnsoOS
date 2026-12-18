import { createMcpHandler, mcpReadNotAllowed, textToolResult, type McpTool } from '../../lib/agent-connect/protocol';
import {
  catalogInputSchema, catalogKinds, catalogOutputSchema, catalogSiteUrl, parseCatalogArgs, publicCatalogSearch,
  starterCatalogOutputSchema,
} from '../../lib/agent-connect/public-catalog';
import { observeTool } from '../../lib/discovery-metrics/tools';

const descriptions = {
  guides: 'Search published Kinnso Picks guides.',
  articles: 'Search public Kinnso travel articles. Cite the original sourceUrl and attribution. Archive results include title and publication metadata only.',
  places: 'Find public tourist places by name, city or country. For a Kinnso draft, use the item url. Cite its sourceUrl and attribution separately.',
  starters: 'Find reviewed Kinnso route starters by route, stop, city or source headline. Each item includes planUrl for the guest Plan my trip review and studioUrl for the creator guide editor; url is the legacy alias of studioUrl. Opening either link is navigation only and saves nothing. Cite the original sourceUrl and attribution.',
};

const catalogTools = catalogKinds.map(kind => ({
  kind,
  definition: {
    name: 'kinnso_search_' + kind,
    description: descriptions[kind],
    inputSchema: catalogInputSchema,
    outputSchema: kind === 'starters' ? starterCatalogOutputSchema : catalogOutputSchema,
    annotations: { readOnlyHint: true },
  },
}));

export function POST(request: Request) {
  const tools: McpTool[] = catalogTools.map(({ kind, definition }) => ({
    definition,
    async invoke(args) {
      const result = await publicCatalogSearch(kind, parseCatalogArgs(args), process.env);
      const response = textToolResult(result, result.status === 'unavailable');
      observeTool(request, { event: 'mcp_search', result });
      return response;
    },
  }));

  return createMcpHandler({
    env: process.env,
    serverInfo: { name: 'kinnso-public-catalog', version: '1.0.0', websiteUrl: catalogSiteUrl },
    tools,
    onDiscovery(method) {
      observeTool(request, method === 'initialize' ? 'mcp_init' : 'mcp_list');
    },
  })(request);
}

export function GET(request: Request) {
  return mcpReadNotAllowed(request, process.env);
}
