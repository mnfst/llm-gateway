/**
 * Unknown arguments are refused, not dropped, through the real SDK: a client
 * that sends `tag` for `tags` must not read every request as if it had
 * filtered, and REST answers 400 for the same mistake.
 */
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import type { JSONRPCMessage } from '@modelcontextprotocol/server';
import { registerAgentTools } from './agents.tools';
import { registerRequestTools } from './requests.tools';
import { registerTagTools } from './tags.tools';
import { registerListViewTools } from './list-views.tools';
import { registerPageLayoutTools } from './page-layouts.tools';
import type { McpOperator } from '../mcp-auth';
import type { McpToolDeps } from '../tool-deps';

const READ_WRITE: McpOperator = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  scopes: new Set(['mcp:read', 'mcp:write']),
};

function makeDeps() {
  return {
    lifecycle: {
      findAgentInfo: jest.fn().mockResolvedValue({ agent_name: 'demo', tags: {} }),
      updateKey: jest.fn().mockResolvedValue({ tags: {}, tagsChanged: false }),
    },
    messages: {
      getMessages: jest.fn().mockResolvedValue({ items: [], next_cursor: null, total_count: 0 }),
    },
    tenantTags: { list: jest.fn().mockResolvedValue([]) },
    listViews: { get: jest.fn().mockResolvedValue({}), apply: jest.fn().mockResolvedValue({}) },
    pageLayouts: { get: jest.fn().mockResolvedValue({}), apply: jest.fn().mockResolvedValue({}) },
    agentListCache: { invalidate: jest.fn().mockResolvedValue(undefined) },
    eventBus: { emit: jest.fn() },
  };
}

async function connect(deps: ReturnType<typeof makeDeps>, operator: McpOperator) {
  const server = new McpServer({ name: 'manifest', version: 'test' });
  registerAgentTools(server, deps as unknown as McpToolDeps, operator);
  registerRequestTools(server, deps as unknown as McpToolDeps, operator);
  registerTagTools(server, deps as unknown as McpToolDeps, operator);
  registerListViewTools(server, deps as unknown as McpToolDeps, operator);
  registerPageLayoutTools(server, deps as unknown as McpToolDeps, operator);
  const [client, serverSide] = InMemoryTransport.createLinkedPair();
  const pending = new Map<number, (msg: JSONRPCMessage) => void>();
  client.onmessage = (msg) => {
    const id = (msg as { id?: number }).id;
    if (id !== undefined) pending.get(id)?.(msg);
  };
  await server.connect(serverSide);
  await client.start();
  let nextId = 0;
  const send = async (message: Record<string, unknown>) => {
    const id = ++nextId;
    const answer = new Promise<JSONRPCMessage>((resolve) => pending.set(id, resolve));
    await client.send({ jsonrpc: '2.0', id, ...message } as JSONRPCMessage);
    return answer;
  };
  await send({
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'spec', version: '1' },
    },
  });
  await client.send({ jsonrpc: '2.0', method: 'notifications/initialized' } as JSONRPCMessage);
  const callTool = async (name: string, args: Record<string, unknown>) => {
    const msg = (await send({
      method: 'tools/call',
      params: { name, arguments: args },
    })) as unknown as { result: { isError?: boolean; content: { text: string }[] } };
    return { error: msg.result.isError === true, text: msg.result.content[0]!.text };
  };
  return { callTool, close: () => server.close() };
}

describe('MCP tools refuse unknown arguments', () => {
  it.each([
    [READ_WRITE, 'manifest_requests_get', { tag: { project: 'web' } }, 'tag'],
    [READ_WRITE, 'manifest_tag_list', { name: 'project' }, 'name'],
    [READ_WRITE, 'manifest_list_view_get', { list: 'keys', view: 'x' }, 'view'],
    [
      READ_WRITE,
      'manifest_list_view_update',
      { list: 'keys', action: 'hide', column: 'team', columns: [] },
      'columns',
    ],
    [READ_WRITE, 'manifest_page_layout_get', { page: 'overview', layout: 'x' }, 'layout'],
    [
      READ_WRITE,
      'manifest_page_layout_update',
      { page: 'overview', action: 'resize', block: 'chart', span: 6, width: 6 },
      'width',
    ],
    [READ_WRITE, 'manifest_agent_get', { agent: 'demo', tags: {} }, 'tags'],
    [READ_WRITE, 'manifest_agent_update', { agent: 'demo', add_tags: { a: 'b' } }, 'add_tags'],
    [READ_WRITE, 'manifest_agent_create', { name: 'x', label: 'y' }, 'label'],
    [
      { ...READ_WRITE, scopes: new Set(['mcp:read']) },
      'manifest_agent_list',
      { playground: true },
      'playground',
    ],
  ])('%#: %s names the unknown argument', async (operator, tool, args, unknown) => {
    const deps = makeDeps();
    const mcp = await connect(deps, operator);
    const res = await mcp.callTool(tool, args);
    expect(res.error).toBe(true);
    expect(res.text).toContain(`Unrecognized key: "${unknown}"`);
    expect(deps.messages.getMessages).not.toHaveBeenCalled();
    expect(deps.lifecycle.updateKey).not.toHaveBeenCalled();
    expect(deps.listViews.get).not.toHaveBeenCalled();
    expect(deps.listViews.apply).not.toHaveBeenCalled();
    expect(deps.pageLayouts.get).not.toHaveBeenCalled();
    expect(deps.pageLayouts.apply).not.toHaveBeenCalled();
    await mcp.close();
  });

  it('still runs a call whose arguments are all known', async () => {
    const deps = makeDeps();
    const mcp = await connect(deps, READ_WRITE);
    const res = await mcp.callTool('manifest_requests_get', { tags: { project: 'web' } });
    expect(res.error).toBe(false);
    expect(deps.messages.getMessages).toHaveBeenCalledWith(
      expect.objectContaining({ tagFilters: { project: 'web' } }),
    );
    await mcp.close();
  });
});
