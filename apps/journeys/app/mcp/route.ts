import { createMcpHandler, mcpReadNotAllowed, textToolResult, type McpTool } from '../../lib/agent-connect/protocol';
import {
  catalogInputSchema, catalogKinds, catalogOutputSchema, catalogSiteUrl, parseCatalogArgs, publicCatalogSearch,
} from '../../lib/agent-connect/public-catalog';

const descriptions = {
  guides: 'Search published Kinnso Picks guides.',
  articles: 'Search public Kinnso travel articles. Cite the original sourceUrl and attribution. Archive results include title and publication metadata only.',
  places: 'Find public tourist places by name, city or country. For a Kinnso draft, use the item url. Cite its sourceUrl and attribution separately.',
};

const tools: McpTool[] = catalogKinds.map(kind => ({
  definition: {
    name: 'kinnso_search_' + kind,
    description: descriptions[kind],
    inputSchema: catalogInputSchema,
    outputSchema: catalogOutputSchema,
    annotations: { readOnlyHint: true },
  },
  async invoke(args) {
    const result = await publicCatalogSearch(kind, parseCatalogArgs(args), process.env);
    return textToolResult(result, result.status === 'unavailable');
  },
}));

export const POST = createMcpHandler({
  env: process.env,
  serverInfo: { name: 'kinnso-public-catalog', version: '1.0.0', websiteUrl: catalogSiteUrl },
  tools,
});

export function GET(request: Request) {
  return mcpReadNotAllowed(request, process.env);
}
