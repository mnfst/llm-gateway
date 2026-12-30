import { HttpException } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/server';
import { createDefaultWorkflow } from 'manifest-shared';
import type { McpOperator } from '../mcp-auth';
import type { McpToolDeps } from '../tool-deps';
import { registerWorkflowTools } from './workflow.tools';

type Handler = (args: Record<string, unknown>) => Promise<unknown>;

const TENANT = 'tenant-1';
const AGENT = { id: 'agent-1', tenant_id: TENANT, name: 'demo', tags: { team: 'growth' } };
const DEFINITION = createDefaultWorkflow();
const SAVED_AT = '2026-12-30T10:00:00.000Z';
const STATE = {
  enabled: false,
  saved: true,
  definition: DEFINITION,
  issues: [],
  updated_at: SAVED_AT,
};
const RUN = { id: 'run-1', created_at: SAVED_AT, request_id: 'req-1', result: { steps: [] } };
const TEST_RESULT = { outcome: 'model', steps: [], preview: { sent: 'hello', restored: null } };

const READ_WRITE: McpOperator = {
  userId: 'user-1',
  tenantId: TENANT,
  scopes: new Set(['mcp:read', 'mcp:write']),
};

function makeDeps() {
  return {
    resolveAgent: { resolve: jest.fn().mockResolvedValue(AGENT) },
    workflow: {
      getState: jest.fn().mockResolvedValue(STATE),
      save: jest.fn().mockResolvedValue({ ...STATE, enabled: true }),
      prepare: jest.fn().mockImplementation(async (_a, _t, draft) => draft),
      getStored: jest.fn().mockResolvedValue(DEFINITION),
    },
    workflowRuns: {
      list: jest.fn().mockResolvedValue([RUN]),
      findByRequest: jest.fn().mockResolvedValue(RUN),
    },
    workflowRuntime: { test: jest.fn().mockResolvedValue(TEST_RESULT) },
    serviceGate: { assertAllowed: jest.fn().mockResolvedValue(undefined) },
  };
}

function register(deps: ReturnType<typeof makeDeps>, operator = READ_WRITE) {
  const tools = new Map<string, Handler>();
  const configs = new Map<string, { description: string }>();
  const server = {
    registerTool: (name: string, config: { description: string }, handler: Handler) => {
      tools.set(name, handler);
      configs.set(name, config);
    },
  } as unknown as McpServer;
  registerWorkflowTools(server, deps as unknown as McpToolDeps, operator);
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

describe('workflow tools: test', () => {
  describe('manifest_workflow_test', () => {
    it('runs the saved workflow on the trimmed message, after the plan gate', async () => {
      const deps = makeDeps();
      const res = await register(deps).call('manifest_workflow_test', {
        agent: 'demo',
        message: '  hello  ',
        metadata: { private: 'true' },
        headers: { 'x-team': 'growth' },
      });
      expect(res.data).toEqual(TEST_RESULT);
      expect(deps.serviceGate.assertAllowed).toHaveBeenCalledWith({
        tenantId: TENANT,
        userId: 'user-1',
      });
      expect(deps.serviceGate.assertAllowed.mock.invocationCallOrder[0]).toBeLessThan(
        deps.workflowRuntime.test.mock.invocationCallOrder[0],
      );
      expect(deps.workflow.getStored).toHaveBeenCalledWith('agent-1', TENANT);
      expect(deps.workflowRuntime.test).toHaveBeenCalledWith(
        DEFINITION,
        { agentId: 'agent-1', tenantId: TENANT, tags: { team: 'growth' } },
        'hello',
        { metadata: { private: 'true' }, headers: { 'x-team': 'growth' } },
      );
    });

    it('tests a draft without saving it, for a key without tags', async () => {
      const deps = makeDeps();
      deps.resolveAgent.resolve.mockResolvedValueOnce({ ...AGENT, tags: null });
      const draft = { version: 1, start: 'request', nodes: [] };
      await register(deps).call('manifest_workflow_test', {
        agent: 'demo',
        message: 'hello',
        definition: draft,
      });
      expect(deps.workflow.prepare).toHaveBeenCalledWith('agent-1', TENANT, draft);
      expect(deps.workflow.getStored).not.toHaveBeenCalled();
      expect(deps.workflowRuntime.test).toHaveBeenCalledWith(
        draft,
        { agentId: 'agent-1', tenantId: TENANT, tags: {} },
        'hello',
        { metadata: {}, headers: {} },
      );
    });

    it('refuses a key that has no saved workflow and no draft', async () => {
      const deps = makeDeps();
      deps.workflow.getStored.mockResolvedValueOnce(null);
      const res = await register(deps).call('manifest_workflow_test', {
        agent: 'demo',
        message: 'hello',
      });
      expect(res).toMatchObject({
        error: true,
        text: 'Save the workflow, or send a definition with the test',
      });
      expect(deps.workflowRuntime.test).not.toHaveBeenCalled();
    });

    it('refuses a blank message before anything is called', async () => {
      const deps = makeDeps();
      const res = await register(deps).call('manifest_workflow_test', {
        agent: 'demo',
        message: '   ',
      });
      expect(res.error).toBe(true);
      expect(deps.serviceGate.assertAllowed).not.toHaveBeenCalled();
    });

    it('stops at the plan gate: no step is run for an account that may not route', async () => {
      const deps = makeDeps();
      deps.serviceGate.assertAllowed.mockRejectedValueOnce(
        new HttpException('[Manifest M204] Subscription required', 402),
      );
      const res = await register(deps).call('manifest_workflow_test', {
        agent: 'demo',
        message: 'hello',
      });
      expect(res).toMatchObject({ error: true, text: '[Manifest M204] Subscription required' });
      expect(deps.resolveAgent.resolve).not.toHaveBeenCalled();
      expect(deps.workflowRuntime.test).not.toHaveBeenCalled();
    });
  });
});
