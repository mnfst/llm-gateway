import { NotFoundException } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/server';
import type { McpOperator } from '../mcp-auth';
import type { McpToolDeps } from '../tool-deps';
import { registerGuideTool } from './environment.tools';
import { WORKFLOW_REVIEW_MCP_RULE, registerWorkflowReviewTools } from './workflow-review.tools';

jest.mock('../../auth/auth.instance', () => ({ authOrigin: 'http://localhost:3001' }));

type Handler = (args: Record<string, unknown>) => Promise<unknown>;
type Config = { description: string; annotations?: { readOnlyHint?: boolean } };

const TENANT = 'tenant-1';
const REVIEW = {
  id: 'review-1',
  agent_name: 'demo',
  request_id: 'req-1',
  node_id: 'decision-1',
  status: 'pending',
  chars: 14,
  created_at: '2026-12-30T10:00:00.000Z',
  decided_at: null,
};
const LISTED = { reviews: [REVIEW], pending: 1 };

const READ_WRITE: McpOperator = {
  userId: 'user-1',
  tenantId: TENANT,
  scopes: new Set(['mcp:read', 'mcp:write']),
};
const READ_ONLY: McpOperator = { ...READ_WRITE, scopes: new Set(['mcp:read']) };

function makeDeps() {
  return {
    resolveAgent: { resolve: jest.fn().mockResolvedValue({ id: 'agent-1', name: 'demo' }) },
    workflowReviews: {
      list: jest.fn().mockResolvedValue(LISTED),
      get: jest.fn(),
      decide: jest.fn(),
      forCaller: jest.fn(),
      keep: jest.fn(),
    },
  };
}

function register(deps: ReturnType<typeof makeDeps>, operator = READ_WRITE) {
  const tools = new Map<string, Handler>();
  const configs = new Map<string, Config>();
  const server = {
    registerTool: (name: string, config: Config, handler: Handler) => {
      tools.set(name, handler);
      configs.set(name, config);
    },
  } as unknown as McpServer;
  registerWorkflowReviewTools(server, deps as unknown as McpToolDeps, operator);
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = (await tools.get(name)!(args)) as {
      content: { text: string }[];
      isError?: boolean;
    };
    const text = res.content[0]!.text;
    return { error: res.isError === true, text, data: res.isError ? undefined : JSON.parse(text) };
  };
  return { tools, configs, call };
}

describe('workflow review tools', () => {
  it.each([
    ['a read-only token', READ_ONLY],
    ['a token that can write', READ_WRITE],
  ])('registers one tool, a read, for %s: nothing reads or decides an answer', (_, operator) => {
    const { tools, configs } = register(makeDeps(), operator);
    expect([...tools.keys()]).toEqual(['manifest_workflow_review_list']);
    expect(configs.get('manifest_workflow_review_list')!.annotations).toEqual({
      readOnlyHint: true,
    });
  });

  it('says in its description that a person decides, not an MCP client', () => {
    const { description } = register(makeDeps()).configs.get('manifest_workflow_review_list')!;
    expect(description).toContain(WORKFLOW_REVIEW_MCP_RULE);
    expect(description).toContain('Never the answer itself');
    expect(WORKFLOW_REVIEW_MCP_RULE).toContain('No MCP tool reads the text of a held answer');
    expect(description).not.toContain('—');
  });

  it('lists the reviews of the tenant: ids, key, status, size and dates, never a text', async () => {
    const deps = makeDeps();
    const res = await register(deps).call('manifest_workflow_review_list', {});
    expect(res.data).toEqual(LISTED);
    expect(res.text).not.toContain('"text"');
    expect(deps.workflowReviews.list).toHaveBeenCalledWith(TENANT, {
      status: undefined,
      agentId: undefined,
      limit: undefined,
    });
    expect(deps.resolveAgent.resolve).not.toHaveBeenCalled();
  });

  it('filters by status, by a key resolved in the tenant, and bounds the list', async () => {
    const deps = makeDeps();
    await register(deps).call('manifest_workflow_review_list', {
      status: 'approved',
      agent: 'demo',
      limit: 5,
    });
    expect(deps.resolveAgent.resolve).toHaveBeenCalledWith(TENANT, 'demo');
    expect(deps.workflowReviews.list).toHaveBeenCalledWith(TENANT, {
      status: 'approved',
      agentId: 'agent-1',
      limit: 5,
    });
  });

  it('answers an error, and lists nothing, for a key the tenant does not have', async () => {
    const deps = makeDeps();
    deps.resolveAgent.resolve.mockRejectedValue(new NotFoundException('Agent not found'));
    const res = await register(deps).call('manifest_workflow_review_list', { agent: 'other' });
    expect(res.error).toBe(true);
    expect(res.text).toContain('Agent not found');
    expect(deps.workflowReviews.list).not.toHaveBeenCalled();
  });

  it('only ever lists: it never reads, decides or keeps an answer', async () => {
    const deps = makeDeps();
    await register(deps).call('manifest_workflow_review_list', { status: 'pending' });
    const { list, ...others } = deps.workflowReviews;
    expect(list).toHaveBeenCalledTimes(1);
    for (const method of Object.values(others)) expect(method).not.toHaveBeenCalled();
  });

  it('is named in the guide, with the rule', async () => {
    const tools = new Map<string, Handler>();
    registerGuideTool({
      registerTool: (name: string, _config: unknown, handler: Handler) => tools.set(name, handler),
    } as unknown as McpServer);
    const res = (await tools.get('manifest_guide')!({})) as { content: { text: string }[] };
    const guide = JSON.parse(res.content[0]!.text) as { workflow: string[] };
    expect(guide.workflow).toContain(
      `Answers held for a person: manifest_workflow_review_list lists them. ${WORKFLOW_REVIEW_MCP_RULE}`,
    );
  });
});
