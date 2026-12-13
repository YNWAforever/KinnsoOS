import { callbackOrigin } from '../auth/callback-origin.ts';
import { CONSOLIDATED_ORIGIN } from '../seo/migration-policy.ts';

type Environment = Record<string, string | undefined>;
type RpcId = string | number;
type JsonObject = Record<string, unknown>;
type ObjectSchema = JsonObject & { type: 'object' };

export type McpToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: JsonObject;
  isError?: boolean;
};

export type McpTool = {
  definition: {
    name: string;
    description: string;
    inputSchema: ObjectSchema;
    outputSchema?: ObjectSchema;
    annotations?: { readOnlyHint?: boolean };
  };
  invoke(args: JsonObject): McpToolResult | Promise<McpToolResult>;
};

type McpOptions = {
  env: Environment;
  serverInfo: { name: string; version: string; websiteUrl?: string };
  tools: readonly McpTool[];
  onDiscovery?(method: 'initialize' | 'tools/list'): void;
};

const versions = ['2025-11-25', '2025-06-18'];
const maxBodyBytes = 64 * 1024;
const noStore = { 'Cache-Control': 'no-store' };
const messages = {
  [-32700]: 'Parse error',
  [-32600]: 'Invalid request',
  [-32601]: 'Method not found',
  [-32602]: 'Invalid params',
  [-32603]: 'Internal error',
};

export class InvalidToolArguments extends Error {}

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function hasOnlyKeys(value: JsonObject, allowed: readonly string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key));
}

export function isAllowedAgentOrigin(request: Request, env: Environment): boolean {
  const origin = request.headers.get('origin');
  if (origin === null) return true;
  const approved = env.KINNSO_SITE_URL === undefined ? CONSOLIDATED_ORIGIN : callbackOrigin(env);
  return origin === approved;
}

export function agentJson(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: noStore });
}

function rpcError(code: keyof typeof messages, id: RpcId | null, status = 200): Response {
  return agentJson({ jsonrpc: '2.0', id, error: { code, message: messages[code] } }, status);
}

function rpcResult(id: RpcId, result: unknown): Response {
  return agentJson({ jsonrpc: '2.0', id, result });
}

export function mcpReadNotAllowed(request: Request, env: Environment): Response {
  if (!isAllowedAgentOrigin(request, env)) return rpcError(-32600, null, 403);
  return new Response(null, { status: 405, headers: { ...noStore, Allow: 'POST' } });
}

export function textToolResult(value: JsonObject, isError = false): McpToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: value,
    ...(isError ? { isError: true } : {}),
  };
}

class BodyTooLarge extends Error {}

async function readBody(request: Request): Promise<string> {
  if (Number(request.headers.get('content-length')) > maxBodyBytes) throw new BodyTooLarge();
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBodyBytes) throw new BodyTooLarge();
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join('');
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function hasDuplicateKeys(source: string): boolean {
  // Scan only after JSON.parse has established valid syntax. Consume strings whole and
  // compare decoded property names within each object, including escaped aliases.
  const objects: Array<Set<string>> = [];
  for (const token of source.matchAll(/"((?:[^"\\]|\\.)*)"(\s*:)?|[{}]/g)) {
    if (token[0] === '{') objects.push(new Set());
    else if (token[0] === '}') objects.pop();
    else if (token[2]) {
      const key = JSON.parse('"' + token[1] + '"') as string;
      const keys = objects[objects.length - 1];
      if (keys.has(key)) return true;
      keys.add(key);
    }
  }
  return false;
}

function acceptsJson(header: string | null): boolean {
  if (!header) return true;
  const ranges = new Map<string, number>();
  for (const range of header.toLowerCase().split(',')) {
    const [type, ...params] = range.trim().split(';').map(part => part.trim());
    const quality = params.find(part => part.startsWith('q='));
    ranges.set(type, quality === undefined ? 1 : Number(quality.slice(2)));
  }
  return (ranges.get('application/json') ?? ranges.get('application/*') ?? ranges.get('*/*') ?? 0) > 0;
}

/** JSON-only handler for a single endpoint. Authorize private callers before invoking it. */
export function createMcpHandler({ env, serverInfo, tools, onDiscovery }: McpOptions) {
  function notify(method: 'initialize' | 'tools/list') {
    if (!onDiscovery) return;
    try {
      void Promise.resolve(onDiscovery(method)).catch(() => {});
    } catch {
      // Observers are optional and cannot alter the protocol response.
    }
  }

  const registry = new Map(tools.map(tool => [tool.definition.name, tool]));
  const definitions = [...registry.values()].map(tool => tool.definition);

  return async (request: Request): Promise<Response> => {
    if (!isAllowedAgentOrigin(request, env)) return rpcError(-32600, null, 403);
    if (request.method !== 'POST') return mcpReadNotAllowed(request, env);
    if (new URL(request.url).search) return rpcError(-32600, null, 400);
    const version = request.headers.get('mcp-protocol-version');
    if (version !== null && !versions.includes(version)) return rpcError(-32600, null, 400);
    if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      return rpcError(-32600, null, 415);
    }
    if (!acceptsJson(request.headers.get('accept'))) return rpcError(-32600, null, 406);

    let input: unknown;
    let body: string;
    try {
      body = await readBody(request);
      input = JSON.parse(body);
    } catch (error) {
      return error instanceof BodyTooLarge ? rpcError(-32600, null, 413) : rpcError(-32700, null, 400);
    }

    if (!isJsonObject(input) || input.jsonrpc !== '2.0' || typeof input.method !== 'string' ||
        !hasOnlyKeys(input, ['jsonrpc', 'id', 'method', 'params']) || hasDuplicateKeys(body)) {
      return rpcError(-32600, null, 400);
    }
    const { id, method } = input;
    const params = input.params === undefined ? {} : input.params;
    const validParams = isJsonObject(params) && (params._meta === undefined || isJsonObject(params._meta));
    if (id === undefined) {
      const initialized = method === 'notifications/initialized' && validParams && hasOnlyKeys(params, ['_meta']);
      return new Response(null, { status: initialized ? 202 : 400, headers: noStore });
    }
    if (typeof id !== 'string' && !(typeof id === 'number' && Number.isFinite(id))) {
      return rpcError(-32600, null, 400);
    }
    if (!validParams) return rpcError(-32602, id);

    switch (method) {
      case 'initialize': {
        const { protocolVersion, capabilities, clientInfo } = params;
        if (!hasOnlyKeys(params, ['protocolVersion', 'capabilities', 'clientInfo', '_meta']) ||
            typeof protocolVersion !== 'string' || !protocolVersion || !isJsonObject(capabilities) ||
            !isJsonObject(clientInfo) || typeof clientInfo.name !== 'string' || !clientInfo.name ||
            typeof clientInfo.version !== 'string' || !clientInfo.version) return rpcError(-32602, id);
        notify(method);
        return rpcResult(id, {
          protocolVersion: versions.includes(protocolVersion) ? protocolVersion : versions[0],
          capabilities: { tools: {} },
          serverInfo,
        });
      }
      case 'ping':
      case 'tools/list':
        if (!hasOnlyKeys(params, ['_meta'])) return rpcError(-32602, id);
        if (method === 'tools/list') notify(method);
        return rpcResult(id, method === 'ping' ? {} : { tools: definitions });
      case 'tools/call': {
        if (!hasOnlyKeys(params, ['name', 'arguments', '_meta']) || typeof params.name !== 'string') {
          return rpcError(-32602, id);
        }
        const tool = registry.get(params.name);
        const args = params.arguments === undefined ? {} : params.arguments;
        if (!tool || !isJsonObject(args)) return rpcError(-32602, id);
        try {
          return rpcResult(id, await tool.invoke(args));
        } catch (error) {
          return rpcError(error instanceof InvalidToolArguments ? -32602 : -32603, id);
        }
      }
      default:
        return rpcError(-32601, id);
    }
  };
}
