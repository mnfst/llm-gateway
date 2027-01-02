import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';
import type { AgentMcpServer } from 'manifest-shared';
import type { McpOperator } from '../mcp-auth';
import type { McpToolDeps } from '../tool-deps';
import { registerMcpServerTools } from './mcp-servers.tools';

const TENANT = 'tenant-1';
const DETAIL: AgentMcpServer = {
  id: 'id-1',
  slug: 'github',
  name: 'GitHub',
  url: 'https://x.test/mcp?key=s3cret&team=a',
  auth_type: 'headers',
  has_credentials: true,
  header_names: ['X-Key'],
  tool_count: 1,
  skipped_tool_count: 0,
  tools_read_at: null,
  last_error: null,
  created_at: '2027-01-01T00:00:00.000Z',
  tools: [{ name: 'echo', exposed_name: 'github_echo', title: null, description: null }],
  skipped_tools: [],
  enabled: true,
  allowed_tools: null,
};
const PAGE = { items: [], next_cursor: null };
const CONFIGURATION = ['url', 'auth_type', 'has_credentials', 'header_names'];

function setup(...scopes: string[]) {
  const deps = {
    resolveAgent: { resolve: jest.fn().mockResolvedValue({ id: 'agent-1', tenant_id: TENANT }) },
    mcpServers: {
      list: jest.fn().mockResolvedValue([DETAIL]),
      get: jest.fn().mockResolvedValue(DETAIL),
      create: jest.fn().mockResolvedValue(DETAIL),
      update: jest.fn().mockResolvedValue(DETAIL),
      refresh: jest.fn().mockResolvedValue(DETAIL),
      remove: jest.fn().mockResolvedValue(undefined),
    },
    mcpAccess: {
      listForAgent: jest.fn().mockResolvedValue([DETAIL]),
      set: jest.fn().mockResolvedValue(DETAIL),
    },
    mcpToolCalls: { list: jest.fn().mockResolvedValue(PAGE) },
  };
  const operator: McpOperator = { userId: 'u', tenantId: TENANT, scopes: new Set(scopes) };
  const server = new McpServer({ name: 'manifest', version: 'test' });
  registerMcpServerTools(server, deps as unknown as McpToolDeps, operator);
  const client = new Client({ name: 'spec', version: '1' });
  const connected = (async () => {
    const [near, far] = InMemoryTransport.createLinkedPair();
    await server.connect(far);
    await client.connect(near);
  })();
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    await connected;
    const answer = await client.callTool({ name: `manifest_mcp_${name}`, arguments: args });
    const text = (answer.content as { text: string }[])[0]!.text;
    return { text, error: answer.isError === true, data: answer.isError ? null : JSON.parse(text) };
  };
  const names = async () => {
    await connected;
    return (await client.listTools()).tools.map(({ name }) => name);
  };
  return { deps, call, names };
}

describe('MCP server tools, read scope', () => {
  it('has no tool that changes anything', async () => {
    expect(await setup('mcp:read').names()).toEqual([
      'manifest_mcp_server_list',
      'manifest_mcp_server_get',
      'manifest_mcp_tool_calls',
    ]);
  });

  it('shows the servers without how they are set up', async () => {
    const { deps, call } = setup('mcp:read');
    const answers = [
      (await call('server_list')).data.servers[0],
      (await call('server_list', { agent: 'demo' })).data.servers[0],
      (await call('server_get', { server: 'github' })).data,
    ];
    for (const answer of answers) {
      expect(answer).toMatchObject({ id: 'id-1', slug: 'github' });
      for (const field of CONFIGURATION) expect(answer).not.toHaveProperty(field);
    }
    expect(answers[1]).toMatchObject({ enabled: true, allowed_tools: null });
    expect(answers[1]).not.toHaveProperty('tools');
    expect(answers[2].tools).toEqual(DETAIL.tools);
    expect(deps.mcpServers.list).toHaveBeenCalledWith(TENANT);
    expect(deps.mcpServers.get).toHaveBeenCalledWith(TENANT, 'id-1');
    expect(deps.resolveAgent.resolve).toHaveBeenCalledWith(TENANT, 'demo');
    expect(deps.mcpAccess.listForAgent).toHaveBeenCalledWith(TENANT, 'agent-1');
  });

  it('reads the log of calls', async () => {
    const { deps, call } = setup('mcp:read');
    expect((await call('tool_calls')).data).toEqual(PAGE);
    expect(deps.mcpToolCalls.list).toHaveBeenCalledWith(TENANT, {});
    await call('tool_calls', { agent: 'demo', server: 'github', status: 'failed', limit: 5 });
    expect(deps.mcpToolCalls.list).toHaveBeenLastCalledWith(TENANT, {
      agent_name: 'demo',
      server_id: 'id-1',
      status: 'failed',
      limit: 5,
    });
  });
});

describe('MCP server tools, write scope', () => {
  it('shows the set-up of a server, with the values in its URL hidden', async () => {
    const { data, text } = await setup('mcp:read', 'mcp:write').call('server_get', {
      server: 'id-1',
    });
    expect(data).toMatchObject({
      url: 'https://x.test/mcp?key=hidden&team=hidden',
      auth_type: 'headers',
      has_credentials: true,
      header_names: ['X-Key'],
    });
    expect(text).not.toContain('s3cret');
  });

  it('adds, updates, refreshes and deletes a server of the tenant', async () => {
    const { deps, call } = setup('mcp:write');
    const input = { name: 'GitHub', url: 'https://x.test/mcp', token: 't-1' };
    const added = await call('server_add', { ...input, name: ' GitHub ' });
    expect(deps.mcpServers.create).toHaveBeenCalledWith(TENANT, input);
    expect(added.data.slug).toBe('github');
    await call('server_update', { server: 'github', slug: 'gh', auth_type: 'none' });
    expect(deps.mcpServers.update).toHaveBeenCalledWith(TENANT, 'id-1', {
      slug: 'gh',
      auth_type: 'none',
    });
    await call('server_refresh', { server: 'github' });
    expect(deps.mcpServers.refresh).toHaveBeenCalledWith(TENANT, 'id-1');
    const deleted = await call('server_delete', { server: 'github' });
    expect(deps.mcpServers.remove).toHaveBeenCalledWith(TENANT, 'id-1');
    expect(deleted.data).toEqual({ deleted: true, id: 'id-1', slug: 'github' });
  });

  it('sets what a key may use', async () => {
    const { deps, call } = setup('mcp:write');
    const target = { agent: 'demo', server: 'github' };
    await call('server_access', { ...target, enabled: true, allowed_tools: ['echo'] });
    expect(deps.mcpAccess.set).toHaveBeenLastCalledWith(TENANT, 'agent-1', 'id-1', {
      enabled: true,
      allowed_tools: ['echo'],
    });
    await call('server_access', { ...target, allowed_tools: null });
    expect(deps.mcpAccess.set).toHaveBeenLastCalledWith(TENANT, 'agent-1', 'id-1', {
      allowed_tools: null,
    });
    const empty = await call('server_access', target);
    expect(empty).toMatchObject({ error: true, text: 'Give enabled, allowed_tools or both.' });
    expect(deps.mcpAccess.set).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['server_get', { server: 'nope' }, 'No MCP server "nope"'],
    ['server_add', { name: 'a', url: 'https://x.test', slug: 'A_b' }, 'lowercase'],
    ['server_add', { name: 'a', url: 'https://x.test', bearer: 'x' }, 'bearer'],
  ])('%s answers what is wrong with %j', async (tool, args, message) => {
    const { deps, call } = setup('mcp:write');
    const answer = await call(tool, args);
    expect(answer.error).toBe(true);
    expect(answer.text).toContain(message);
    expect(deps.mcpServers.create).not.toHaveBeenCalled();
  });
});
