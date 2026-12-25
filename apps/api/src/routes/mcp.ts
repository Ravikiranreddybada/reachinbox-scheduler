import { Router } from 'express';
import { z } from 'zod';
import { ACTIONS, actionNamed, toApiCall } from '../domain/actions.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { callOwnApi } from '../services/loopback.js';

/**
 * MCP server (E03): JSON-RPC 2.0 over streamable HTTP, without sessions, at
 * POST /mcp. It needs an API key (Authorization: Bearer). Every tool is one
 * call to the same API with the same key, so the key's role and scope decide
 * what runs: a read-only key can list but not change, and only a key with
 * send rights can send.
 */
const router = Router();
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_RESULT_CHARS = 100_000;

const message = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});
type Message = z.infer<typeof message>;

const tools = ACTIONS.map((action) => ({
  name: action.name,
  title: action.title,
  description: action.sends
    ? `${action.description} Needs an API key with send rights.`
    : action.description,
  inputSchema: z.toJSONSchema(action.input, { io: 'input' }),
  annotations: {
    title: action.title,
    readOnlyHint: action.method === 'GET',
    destructiveHint: false,
    idempotentHint: action.method === 'GET',
    openWorldHint: Boolean(action.sends),
  },
}));

const rpcError = (id: Message['id'], code: number, text: string) => ({
  jsonrpc: '2.0' as const,
  id: id ?? null,
  error: { code, message: text },
});

async function answer(req: Parameters<typeof callOwnApi>[0], msg: Message) {
  const result = (value: unknown) => ({ jsonrpc: '2.0' as const, id: msg.id!, result: value });
  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '');
      return result({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'supmail', title: 'SupMail', version: '1.0.0' },
        instructions:
          'SupMail cold email outreach. Read before you change. Sending tools need a key with send rights; a draft campaign sends nothing until launched.',
      });
    }
    case 'ping':
      return result({});
    case 'tools/list':
      return result({ tools });
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const action = actionNamed(name);
      if (!action) return rpcError(msg.id, -32602, `Unknown tool: ${name}`);
      const parsed = z
        .object({})
        .passthrough()
        .safeParse(msg.params?.arguments ?? {});
      let call;
      try {
        call = toApiCall(action, parsed.success ? parsed.data : {});
      } catch (error) {
        const text =
          error instanceof z.ZodError
            ? error.issues
                .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
                .join('; ')
            : 'The input is not valid.';
        return result({ content: [{ type: 'text', text }], isError: true });
      }
      const { status, body } = await callOwnApi(req, call, {
        authorization: req.get('authorization'),
      });
      const text = JSON.stringify(body ?? { status }, null, 1).slice(0, MAX_RESULT_CHARS);
      return result({
        content: [{ type: 'text', text }],
        ...(status >= 400 ? { isError: true } : { structuredContent: { status, body } }),
      });
    }
    default:
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const batch = Array.isArray(req.body);
    const items = (batch ? req.body : [req.body]) as unknown[];
    if (!items.length || items.length > 20) {
      return res.status(400).json(rpcError(undefined, -32600, 'Send one to 20 messages.'));
    }
    const replies = [];
    for (const item of items) {
      const parsed = message.safeParse(item);
      if (!parsed.success) {
        replies.push(rpcError(undefined, -32600, 'Invalid JSON-RPC message.'));
        continue;
      }
      // Notifications and answers from the client need no reply.
      if (parsed.data.id === undefined) continue;
      replies.push(await answer(req, parsed.data));
    }
    if (!replies.length) return res.status(202).end();
    res.json(batch ? replies : replies[0]);
  }),
);

// No server-sent stream: every answer comes back on the POST.
router.get('/', (_req, res) => res.status(405).set('Allow', 'POST').json({ error: 'Use POST.' }));
router.delete('/', (_req, res) =>
  res.status(405).set('Allow', 'POST').json({ error: 'Use POST.' }),
);

export default router;
