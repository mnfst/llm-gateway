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
import { registerWorkflowTools } from './workflow.tools';
import { registerWorkflowReviewTools } from './workflow-review.tools';
import { registerGuardrailTools } from './guardrails.tools';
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
    resolveAgent: {
      resolve: jest.fn().mockResolvedValue({ id: 'agent-1', tenant_id: 'tenant-1' }),
    },
    workflow: {
      getState: jest.fn().mockResolvedValue({}),
      save: jest.fn().mockResolvedValue({}),
      reset: jest.fn().mockResolvedValue({}),
    },
    workflowRuns: { list: jest.fn().mockResolvedValue([]) },
    workflowReviews: { list: jest.fn().mockResolvedValue({ reviews: [], pending: 0 }) },
    workflowRuntime: { test: jest.fn().mockResolvedValue({}) },
    guardrails: {
      list: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      remove: jest.fn().mockResolvedValue(undefined),
    },
    guardrailChecks: { test: jest.fn().mockResolvedValue({}) },
    serviceGate: { assertAllowed: jest.fn().mockResolvedValue(undefined) },
  };
}

async function connect(deps: ReturnType<typeof makeDeps>, operator: McpOperator) {
  const server = new McpServer({ name: 'manifest', version: 'test' });
  registerAgentTools(server, deps as unknown as McpToolDeps, operator);
  registerRequestTools(server, deps as unknown as McpToolDeps, operator);
  registerTagTools(server, deps as unknown as McpToolDeps, operator);
  registerListViewTools(server, deps as unknown as McpToolDeps, operator);
  registerPageLayoutTools(server, deps as unknown as McpToolDeps, operator);
  registerWorkflowTools(server, deps as unknown as McpToolDeps, operator);
  registerWorkflowReviewTools(server, deps as unknown as McpToolDeps, operator);
  registerGuardrailTools(server, deps as unknown as McpToolDeps, operator);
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
    [READ_WRITE, 'manifest_workflow_get', { agent: 'demo', key: 'demo' }, 'key'],
    [READ_WRITE, 'manifest_workflow_runs', { agent: 'demo', count: 5 }, 'count'],
    [READ_WRITE, 'manifest_workflow_review_list', { status: 'pending', id: 'review-1' }, 'id'],
    [READ_WRITE, 'manifest_workflow_review_list', { decision: 'approve' }, 'decision'],
    [
      READ_WRITE,
      'manifest_workflow_update',
      { agent: 'demo', definition: {}, enabled: true },
      'enabled',
    ],
    [READ_WRITE, 'manifest_workflow_reset', { agent: 'demo', yes: true }, 'yes'],
    [READ_WRITE, 'manifest_workflow_test', { agent: 'demo', message: 'hi', text: 'hi' }, 'text'],
    [READ_WRITE, 'manifest_guardrail_list', { type: 'decision' }, 'type'],
    [READ_WRITE, 'manifest_guardrail_catalog', { category: 'decision' }, 'category'],
    [
      READ_WRITE,
      'manifest_guardrail_connect',
      { service: 'presidio', name: 'PII', provider: 'presidio' },
      'provider',
    ],
    [READ_WRITE, 'manifest_guardrail_update', { connection: 'PII', apiKey: 'k' }, 'apiKey'],
    [READ_WRITE, 'manifest_guardrail_remove', { connection: 'PII', yes: true }, 'yes'],
    [READ_WRITE, 'manifest_guardrail_test', { connection: 'PII', message: 'hi' }, 'message'],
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
    const workflowServices = [
      deps.workflow,
      deps.workflowRuns,
      deps.workflowReviews,
      deps.workflowRuntime,
    ];
    for (const service of workflowServices) {
      for (const method of Object.values(service)) expect(method).not.toHaveBeenCalled();
    }
    for (const service of [deps.guardrails, deps.guardrailChecks, deps.serviceGate]) {
      for (const method of Object.values(service)) expect(method).not.toHaveBeenCalled();
    }
    await mcp.close();
  });

  it.each([
    ['manifest_workflow_update', { agent: 'demo', definition: 'not an object' }],
    ['manifest_workflow_update', { agent: 'demo' }],
    ['manifest_workflow_reset', {}],
    ['manifest_workflow_test', { agent: 'demo', message: 'x'.repeat(8001) }],
    ['manifest_workflow_runs', { agent: 'demo', limit: 51 }],
    ['manifest_workflow_review_list', { status: 'held' }],
    ['manifest_workflow_review_list', { limit: 101 }],
    ['manifest_guardrail_connect', { service: 'not_a_service', name: 'x' }],
    ['manifest_guardrail_list', { kind: 'model' }],
    ['manifest_guardrail_test', { connection: 'PII', text: 'hi', phase: 'before' }],
  ])('%s refuses %j before any service is called', async (tool, args) => {
    const deps = makeDeps();
    const mcp = await connect(deps, READ_WRITE);
    const res = await mcp.callTool(tool, args);
    expect(res.error).toBe(true);
    expect(deps.workflow.save).not.toHaveBeenCalled();
    expect(deps.workflow.reset).not.toHaveBeenCalled();
    expect(deps.workflowRuntime.test).not.toHaveBeenCalled();
    expect(deps.workflowReviews.list).not.toHaveBeenCalled();
    expect(deps.guardrails.create).not.toHaveBeenCalled();
    expect(deps.guardrails.list).not.toHaveBeenCalled();
    expect(deps.guardrailChecks.test).not.toHaveBeenCalled();
    await mcp.close();
  });

  it('runs the workflow and guardrail tools through the real schemas', async () => {
    const deps = makeDeps();
    const mcp = await connect(deps, READ_WRITE);
    const definition = { version: 1, start: 'request', nodes: [] };
    const saved = await mcp.callTool('manifest_workflow_update', {
      agent: 'demo',
      definition,
      updated_at: null,
    });
    expect(saved.error).toBe(false);
    expect(deps.workflow.save).toHaveBeenCalledWith('agent-1', 'tenant-1', definition, null);
    const reset = await mcp.callTool('manifest_workflow_reset', { agent: 'demo' });
    expect(reset.error).toBe(false);
    expect(deps.workflow.reset).toHaveBeenCalledWith('agent-1', 'tenant-1');
    const connected = await mcp.callTool('manifest_guardrail_connect', {
      service: 'presidio',
      name: 'PII',
      settings: { baseUrl: 'http://localhost:5002' },
    });
    expect(connected.error).toBe(false);
    expect(deps.guardrails.create).toHaveBeenCalledWith('tenant-1', {
      provider: 'presidio',
      name: 'PII',
      settings: { baseUrl: 'http://localhost:5002' },
    });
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
