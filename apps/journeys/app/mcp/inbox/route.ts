import { uuid } from '../../../lib/api/validation';
import { deliveryService, tokenDigest } from '../../../lib/agent-connect/delivery.server';
import { draftSchema, parseAgentDraft } from '../../../lib/agent-connect/draft';
import {
  agentJson, createMcpHandler, hasOnlyKeys, InvalidToolArguments, isAllowedAgentOrigin,
  mcpReadNotAllowed, textToolResult, type McpTool,
} from '../../../lib/agent-connect/protocol';

export function GET(request: Request) {
  return mcpReadNotAllowed(request, process.env);
}

function unauthorized() {
  const response = agentJson({ error: 'unauthorized' }, 401);
  response.headers.set('WWW-Authenticate', 'Bearer');
  return response;
}

export async function POST(request: Request) {
  if (!isAllowedAgentOrigin(request, process.env)) return agentJson({ error: 'forbidden' }, 403);
  if (new URL(request.url).search) return agentJson({ error: 'invalid_request' }, 400);
  const token = /^Bearer (kp1_[A-Za-z0-9_-]{43})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token || !token.startsWith('kp1_')) return unauthorized();
  try {
    const service = deliveryService();
    if (!service) return agentJson({ error: 'unavailable' }, 503);
    const digest = tokenDigest(token);
    const check = await service.authorized(digest);
    if (check.error) return agentJson({ error: 'unavailable' }, 503);
    if (check.data !== true) return unauthorized();

    const submit: McpTool = {
      definition: {
        name: 'kinnso_submit_draft',
        description: 'Submit one private proposal for owner review. Reuse the request ID only to retry the same draft.',
        inputSchema: {
          type: 'object', additionalProperties: false, required: ['requestId', 'draft'],
          properties: { requestId: { type: 'string', format: 'uuid' }, draft: draftSchema },
        },
      },
      async invoke(args) {
        if (!hasOnlyKeys(args, ['requestId', 'draft']) || !uuid(args.requestId)) throw new InvalidToolArguments();
        let draft;
        try { draft = parseAgentDraft(args.draft); } catch { throw new InvalidToolArguments(); }
        const { data, error } = await service.submit(digest, args.requestId, draft);
        if (!error && uuid(data)) return textToolResult({ receiptId: data });
        const message = error?.message;
        if (message === 'invalid_draft') throw new InvalidToolArguments();
        const code = message === 'idempotency_conflict' ? 'request_conflict' :
          message === 'agent_limit' ? 'limit_reached' : message === 'forbidden' ? 'unauthorized' : 'unavailable';
        return textToolResult({ error: code }, true);
      },
    };
    return await createMcpHandler({
      env: process.env, serverInfo: { name: 'kinnso-proposal-inbox', version: '1.0.0' }, tools: [submit],
    })(request);
  } catch {
    return agentJson({ error: 'unavailable' }, 503);
  }
}
