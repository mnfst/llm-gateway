import { buildMcpServer } from './mcp-server.factory';
import { McpToolDeps } from './tool-deps';
import { McpOperator } from './mcp-auth';

jest.mock('../auth/auth.instance', () => ({ authOrigin: 'http://localhost:3001' }));

interface FakeServer {
  tools: string[];
  info: unknown;
  opts: unknown;
}
const mockInstances: FakeServer[] = [];

jest.mock('@modelcontextprotocol/server', () => ({
  McpServer: jest.fn().mockImplementation(function (
    this: FakeServer,
    info: unknown,
    opts: unknown,
  ) {
    this.info = info;
    this.opts = opts;
    this.tools = [];
    (this as unknown as { registerTool: (name: string) => void }).registerTool = (name: string) =>
      this.tools.push(name);
    mockInstances.push(this);
  }),
  createMcpHandler: jest.fn(),
}));

const deps = {} as McpToolDeps;

describe('buildMcpServer', () => {
  it('registers the full tool set for a read+write token', () => {
    const server = buildMcpServer(deps, {
      userId: 'u',
      tenantId: 't',
      scopes: new Set(['mcp:read', 'mcp:write']),
    }) as unknown as FakeServer;
    expect(server.tools).toContain('manifest_agent_create');
    expect(server.tools).toContain('manifest_provider_connect');
    expect(server.tools).toContain('manifest_routing_test');
    expect(server.tools).toContain('manifest_guide');
    for (const tool of [
      'manifest_workflow_get',
      'manifest_workflow_runs',
      'manifest_workflow_update',
      'manifest_workflow_reset',
      'manifest_workflow_test',
      'manifest_workflow_review_list',
      'manifest_guardrail_list',
      'manifest_guardrail_catalog',
      'manifest_guardrail_connect',
      'manifest_guardrail_update',
      'manifest_guardrail_remove',
      'manifest_guardrail_test',
    ]) {
      expect(server.tools).toContain(tool);
    }
    expect(JSON.stringify(server.opts)).toContain('create, update, and delete');
    expect(JSON.stringify(server.opts)).toContain('guardrails and decision models');
    expect(JSON.stringify(server.opts)).toContain('once saved it always runs');
    expect(JSON.stringify(server.opts)).toContain('never read, released or kept back from here');
    // An answer held for a person is listed, and that is all: no tool reads or decides one.
    expect(server.tools.filter((tool) => tool.includes('review'))).toEqual([
      'manifest_workflow_review_list',
    ]);
  });

  // A per-POST server can never push a list-changed notification, and the bit
  // is what makes a client open a `subscriptions/listen` stream against this
  // endpoint. `McpServer` sets it by default once a tool is registered.
  it('does not advertise tools.listChanged on the stateless transport', () => {
    const server = buildMcpServer(deps, {
      userId: 'u',
      tenantId: 't',
      scopes: new Set(['mcp:read']),
    }) as unknown as FakeServer;
    expect(server.opts).toMatchObject({ capabilities: { tools: { listChanged: false } } });
  });

  it('hides write tools from a read-only token', () => {
    const server = buildMcpServer(deps, {
      userId: 'u',
      tenantId: 't',
      scopes: new Set(['mcp:read']),
    } satisfies McpOperator) as unknown as FakeServer;
    expect(server.tools).toContain('manifest_agent_list');
    expect(server.tools).not.toContain('manifest_agent_create');
    expect(server.tools).toContain('manifest_workflow_get');
    expect(server.tools).toContain('manifest_guardrail_catalog');
    expect(server.tools).toContain('manifest_workflow_review_list');
    for (const tool of server.tools) {
      expect(tool).not.toMatch(
        /^manifest_(workflow|guardrail)_(update|reset|test|connect|remove)$/,
      );
    }
    expect(JSON.stringify(server.opts)).toContain('read-only');
  });
});
