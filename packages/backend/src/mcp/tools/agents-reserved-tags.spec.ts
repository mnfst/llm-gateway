/**
 * LEAD-D9 on the MCP surface, through the real SDK: the JSON-RPC body is
 * JSON.parse'd text, so "__proto__" arrives as an own key, exactly as it does
 * over HTTP, and the SDK validates the tool arguments before the handler runs.
 */
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import type { JSONRPCMessage } from '@modelcontextprotocol/server';
import { registerAgentTools } from './agents.tools';
import type { McpOperator } from '../mcp-auth';
import type { McpToolDeps } from '../tool-deps';

const TENANT = 'tenant-1';
const OPERATOR: McpOperator = {
  userId: 'user-1',
  tenantId: TENANT,
  scopes: new Set(['mcp:read', 'mcp:write']),
};

function makeDeps() {
  return {
    lifecycle: {
      findAgentInfo: jest.fn().mockResolvedValue({ agent_name: 'demo', tags: {} }),
      updateKey: jest.fn().mockResolvedValue({ tags: { team: 'growth' }, tagsChanged: true }),
    },
    apiKeys: {
      onboardAgent: jest.fn().mockResolvedValue({
        agentId: 'agent-1',
        tenantId: TENANT,
        apiKey: 'mnfst_secret',
        tags: {},
      }),
    },
    agentRepo: { findOne: jest.fn().mockResolvedValue(null) },
    providers: { enableAllProvidersForAgent: jest.fn().mockResolvedValue(undefined) },
    eventBus: { emit: jest.fn() },
    agentListCache: { invalidate: jest.fn().mockResolvedValue(undefined) },
    cacheManager: { del: jest.fn().mockResolvedValue(undefined) },
    routingCache: { invalidateTenant: jest.fn().mockResolvedValue(undefined) },
  };
}

/** Starts a real McpServer with the agent tools and returns a raw JSON-RPC caller. */
async function connect(deps: ReturnType<typeof makeDeps>) {
  const server = new McpServer({ name: 'manifest', version: 'test' });
  registerAgentTools(server, deps as unknown as McpToolDeps, OPERATOR);
  const [client, serverSide] = InMemoryTransport.createLinkedPair();
  const pending = new Map<number, (msg: JSONRPCMessage) => void>();
  client.onmessage = (msg) => {
    const id = (msg as { id?: number }).id;
    if (id !== undefined) pending.get(id)?.(msg);
  };
  await server.connect(serverSide);
  await client.start();
  let nextId = 0;
  const send = async (json: string) => {
    const message = JSON.parse(json) as JSONRPCMessage & { id: number };
    message.id = ++nextId;
    const answer = new Promise<JSONRPCMessage>((resolve) => pending.set(message.id, resolve));
    await client.send(message);
    return answer;
  };
  await send(
    '{"jsonrpc":"2.0","method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"spec","version":"1"}}}',
  );
  await client.send({ jsonrpc: '2.0', method: 'notifications/initialized' } as JSONRPCMessage);
  const callTool = async (name: string, argumentsJson: string) => {
    const msg = (await send(
      `{"jsonrpc":"2.0","method":"tools/call","params":{"name":"${name}","arguments":${argumentsJson}}}`,
    )) as unknown as { result: { isError?: boolean; content: { text: string }[] } };
    return { error: msg.result.isError === true, text: msg.result.content[0]!.text };
  };
  return { callTool, close: () => server.close() };
}

describe('MCP agent tools refuse the reserved tag names (LEAD-D9)', () => {
  it.each(['__proto__', 'constructor', 'prototype'])(
    'manifest_agent_update refuses tags {"%s": "x"} and writes nothing',
    async (reserved) => {
      const deps = makeDeps();
      const mcp = await connect(deps);
      const res = await mcp.callTool(
        'manifest_agent_update',
        `{"agent":"demo","tags":{"${reserved}":"x","team":"data"}}`,
      );
      expect(res.error).toBe(true);
      expect(res.text).toContain(`The tag name "${reserved}" is reserved.`);
      expect(deps.lifecycle.updateKey).not.toHaveBeenCalled();
      await mcp.close();
    },
  );

  it('manifest_agent_create refuses a reserved name and creates no key', async () => {
    const deps = makeDeps();
    const mcp = await connect(deps);
    const res = await mcp.callTool(
      'manifest_agent_create',
      '{"name":"mcp-made","tags":{"__proto__":"x"}}',
    );
    expect(res.error).toBe(true);
    expect(res.text).toContain('The tag name "__proto__" is reserved.');
    expect(deps.apiKeys.onboardAgent).not.toHaveBeenCalled();
    await mcp.close();
  });

  it('still saves ordinary tags through the same path', async () => {
    const deps = makeDeps();
    const mcp = await connect(deps);
    const res = await mcp.callTool(
      'manifest_agent_update',
      '{"agent":"demo","tags":{"team":"data"}}',
    );
    expect(res.error).toBe(false);
    expect(deps.lifecycle.updateKey).toHaveBeenCalledWith(TENANT, 'demo', {
      tags: { team: 'data' },
    });
    await mcp.close();
  });
});
