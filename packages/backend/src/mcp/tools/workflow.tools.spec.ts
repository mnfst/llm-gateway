import { BadRequestException, ConflictException } from '@nestjs/common';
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
const READ_ONLY: McpOperator = { ...READ_WRITE, scopes: new Set(['mcp:read']) };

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

describe('workflow tools', () => {
  it('registers the read tools for a read-only token and the write tools with mcp:write', () => {
    expect([...register(makeDeps(), READ_ONLY).tools.keys()]).toEqual([
      'manifest_workflow_get',
      'manifest_workflow_runs',
    ]);
    expect([...register(makeDeps()).tools.keys()]).toEqual([
      'manifest_workflow_get',
      'manifest_workflow_runs',
      'manifest_workflow_update',
      'manifest_workflow_test',
    ]);
  });

  it('says that a test calls the connected services for real', () => {
    const { configs } = register(makeDeps());
    expect(configs.get('manifest_workflow_test')!.description).toContain('called for real');
    expect(configs.get('manifest_workflow_runs')!.description).toContain('kept 30 days');
  });

  describe('manifest_workflow_get', () => {
    it('answers the state of the key, read in the tenant of the token', async () => {
      const deps = makeDeps();
      const res = await register(deps).call('manifest_workflow_get', { agent: 'demo' });
      expect(res.data).toEqual(STATE);
      expect(deps.resolveAgent.resolve).toHaveBeenCalledWith(TENANT, 'demo');
      expect(deps.workflow.getState).toHaveBeenCalledWith('agent-1', TENANT);
    });

    it('answers an unknown key as an error', async () => {
      const deps = makeDeps();
      deps.resolveAgent.resolve.mockRejectedValueOnce(new Error('Agent "x" not found'));
      const res = await register(deps).call('manifest_workflow_get', { agent: 'x' });
      expect(res).toMatchObject({ error: true, text: 'Agent "x" not found' });
    });
  });

  describe('manifest_workflow_runs', () => {
    it('lists the last runs of a key, with the limit', async () => {
      const deps = makeDeps();
      const { call } = register(deps);
      expect((await call('manifest_workflow_runs', { agent: 'demo', limit: 5 })).data).toEqual({
        runs: [RUN],
      });
      expect(deps.workflowRuns.list).toHaveBeenCalledWith('agent-1', 5);
      await call('manifest_workflow_runs', { agent: 'demo' });
      expect(deps.workflowRuns.list).toHaveBeenLastCalledWith('agent-1', undefined);
    });

    it('answers the run of one request, scoped by tenant', async () => {
      const deps = makeDeps();
      const { call } = register(deps);
      expect((await call('manifest_workflow_runs', { request_id: 'req-1' })).data).toEqual({
        run: RUN,
      });
      expect(deps.workflowRuns.findByRequest).toHaveBeenCalledWith(TENANT, 'req-1');
      expect(deps.resolveAgent.resolve).not.toHaveBeenCalled();
      deps.workflowRuns.findByRequest.mockResolvedValueOnce(null);
      expect((await call('manifest_workflow_runs', { request_id: 'none' })).data).toEqual({
        run: null,
      });
    });

    it.each([[{}], [{ agent: 'demo', request_id: 'req-1' }]])(
      'refuses %j: one of agent and request_id',
      async (args) => {
        const deps = makeDeps();
        const res = await register(deps).call('manifest_workflow_runs', args);
        expect(res.error).toBe(true);
        expect(res.text).toContain('one of agent');
        expect(deps.workflowRuns.list).not.toHaveBeenCalled();
        expect(deps.workflowRuns.findByRequest).not.toHaveBeenCalled();
      },
    );
  });

  describe('manifest_workflow_update', () => {
    it('saves a definition with the switch and the date it was loaded with', async () => {
      const deps = makeDeps();
      const res = await register(deps).call('manifest_workflow_update', {
        agent: 'demo',
        definition: DEFINITION,
        enabled: true,
        updated_at: SAVED_AT,
      });
      expect(res.data).toMatchObject({ enabled: true, saved: true });
      expect(deps.workflow.save).toHaveBeenCalledWith(
        'agent-1',
        TENANT,
        DEFINITION,
        true,
        SAVED_AT,
      );
      expect(deps.workflow.getState).not.toHaveBeenCalled();
    });

    it('saves a definition alone: the switch and the precondition are left out', async () => {
      const deps = makeDeps();
      await register(deps).call('manifest_workflow_update', {
        agent: 'demo',
        definition: DEFINITION,
      });
      expect(deps.workflow.save).toHaveBeenCalledWith(
        'agent-1',
        TENANT,
        DEFINITION,
        undefined,
        undefined,
      );
    });

    it('passes a null updated_at through: the caller saw no saved workflow', async () => {
      const deps = makeDeps();
      await register(deps).call('manifest_workflow_update', {
        agent: 'demo',
        definition: DEFINITION,
        updated_at: null,
      });
      expect(deps.workflow.save).toHaveBeenCalledWith(
        'agent-1',
        TENANT,
        DEFINITION,
        undefined,
        null,
      );
    });

    it('switches the saved workflow on, guarded by the date it was just read with', async () => {
      const deps = makeDeps();
      await register(deps).call('manifest_workflow_update', { agent: 'demo', enabled: true });
      expect(deps.workflow.getState).toHaveBeenCalledWith('agent-1', TENANT);
      expect(deps.workflow.save).toHaveBeenCalledWith(
        'agent-1',
        TENANT,
        DEFINITION,
        true,
        SAVED_AT,
      );
    });

    it('switches with the date the caller loaded when it sends one', async () => {
      const deps = makeDeps();
      await register(deps).call('manifest_workflow_update', {
        agent: 'demo',
        enabled: false,
        updated_at: '2026-12-01T00:00:00.000Z',
      });
      expect(deps.workflow.save).toHaveBeenCalledWith(
        'agent-1',
        TENANT,
        DEFINITION,
        false,
        '2026-12-01T00:00:00.000Z',
      );
    });

    it('refuses to switch a workflow whose saved steps cannot be read', async () => {
      const deps = makeDeps();
      deps.workflow.getState.mockResolvedValueOnce({ ...STATE, problem: 'unreadable' });
      const res = await register(deps).call('manifest_workflow_update', {
        agent: 'demo',
        enabled: false,
      });
      expect(res.error).toBe(true);
      expect(res.text).toContain('send a definition');
      expect(deps.workflow.save).not.toHaveBeenCalled();
    });

    it('refuses a call with neither a definition nor the switch', async () => {
      const deps = makeDeps();
      const res = await register(deps).call('manifest_workflow_update', { agent: 'demo' });
      expect(res.error).toBe(true);
      expect(deps.resolveAgent.resolve).not.toHaveBeenCalled();
    });

    it('answers the validation message of an invalid definition', async () => {
      const deps = makeDeps();
      deps.workflow.save.mockRejectedValueOnce(
        new BadRequestException('A workflow needs a start step'),
      );
      const res = await register(deps).call('manifest_workflow_update', {
        agent: 'demo',
        definition: { version: 1 },
      });
      expect(res).toMatchObject({ error: true, text: 'A workflow needs a start step' });
    });

    it('answers the conflict when the workflow changed since it was loaded', async () => {
      const deps = makeDeps();
      deps.workflow.save.mockRejectedValueOnce(new ConflictException('This workflow was changed'));
      const res = await register(deps).call('manifest_workflow_update', {
        agent: 'demo',
        definition: DEFINITION,
        updated_at: SAVED_AT,
      });
      expect(res).toMatchObject({ error: true, text: 'This workflow was changed' });
    });
  });
});
