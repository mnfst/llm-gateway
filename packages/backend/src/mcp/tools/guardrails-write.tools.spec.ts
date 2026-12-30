import { ConflictException, HttpException } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/server';
import type { GuardrailConnection } from 'manifest-shared';
import type { McpOperator } from '../mcp-auth';
import type { McpToolDeps } from '../tool-deps';
import { registerGuardrailTools } from './guardrails.tools';

type Handler = (args: Record<string, unknown>) => Promise<unknown>;

const TENANT = 'tenant-1';
const connection = (over: Partial<GuardrailConnection>): GuardrailConnection => ({
  id: 'g-1',
  provider: 'llama_guard',
  name: 'Llama Guard',
  settings: { baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-guard' },
  has_api_key: true,
  used_by: ['demo'],
  created_at: '2026-12-30T10:00:00.000Z',
  updated_at: '2026-12-30T10:00:00.000Z',
  ...over,
});
const LLAMA = connection({});
const PRESIDIO = connection({
  id: 'g-2',
  provider: 'presidio',
  name: 'PII',
  settings: { baseUrl: 'http://localhost:5002' },
  has_api_key: false,
  used_by: [],
});
const DECIDER = connection({
  id: 'g-3',
  provider: 'vercel_ai_gateway',
  name: 'Decider',
  settings: { model: 'typesafe-ai/jev' },
  used_by: [],
});
const RETIRED = connection({ id: 'g-4', provider: 'gone' as never, name: 'Old', used_by: [] });
const TEST_RESULT = { ok: true, duration_ms: 12, result: null, answer: null, error: null };

const READ_WRITE: McpOperator = {
  userId: 'user-1',
  tenantId: TENANT,
  scopes: new Set(['mcp:read', 'mcp:write']),
};

function makeDeps() {
  return {
    guardrails: {
      list: jest.fn().mockResolvedValue([LLAMA, PRESIDIO, DECIDER, RETIRED]),
      create: jest.fn().mockResolvedValue(LLAMA),
      update: jest.fn().mockResolvedValue(LLAMA),
      remove: jest.fn().mockResolvedValue(undefined),
    },
    guardrailChecks: { test: jest.fn().mockResolvedValue(TEST_RESULT) },
    serviceGate: { assertAllowed: jest.fn().mockResolvedValue(undefined) },
  };
}

function register(deps: ReturnType<typeof makeDeps>, operator = READ_WRITE) {
  const tools = new Map<string, Handler>();
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => tools.set(name, handler),
  } as unknown as McpServer;
  registerGuardrailTools(server, deps as unknown as McpToolDeps, operator);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await tools.get(name)!(args)) as {
      content: { text: string }[];
      isError?: boolean;
    };
    const text = res.content[0]!.text;
    return { error: res.isError === true, text, data: res.isError ? undefined : JSON.parse(text) };
  };
  return { tools, call };
}

describe('guardrail tools: update, remove, test', () => {
  describe('manifest_guardrail_update', () => {
    it('finds the connection by name, whatever its case, and keeps the other settings', async () => {
      const deps = makeDeps();
      await register(deps).call('manifest_guardrail_update', {
        connection: ' llama guard ',
        settings: { model: 'llama-guard-4', ignoreCategories: '' },
      });
      expect(deps.guardrails.update).toHaveBeenCalledWith(TENANT, 'g-1', {
        settings: {
          baseUrl: 'https://api.groq.com/openai/v1',
          model: 'llama-guard-4',
          ignoreCategories: '',
        },
      });
    });

    it('finds the connection by id, renames it and replaces or removes its key', async () => {
      const deps = makeDeps();
      const { call } = register(deps);
      await call('manifest_guardrail_update', { connection: 'g-2', name: 'Personal data' });
      expect(deps.guardrails.update).toHaveBeenLastCalledWith(TENANT, 'g-2', {
        name: 'Personal data',
      });
      await call('manifest_guardrail_update', { connection: 'g-1', api_key: 'gsk_new' });
      expect(deps.guardrails.update).toHaveBeenLastCalledWith(TENANT, 'g-1', {
        api_key: 'gsk_new',
      });
      await call('manifest_guardrail_update', { connection: 'g-1', api_key: null });
      expect(deps.guardrails.update).toHaveBeenLastCalledWith(TENANT, 'g-1', { api_key: null });
    });

    it('refuses a setting the service does not have', async () => {
      const deps = makeDeps();
      const res = await register(deps).call('manifest_guardrail_update', {
        connection: 'PII',
        settings: { model: 'x' },
      });
      expect(res.error).toBe(true);
      expect(res.text).toContain('Presidio has no setting "model"');
      expect(deps.guardrails.update).not.toHaveBeenCalled();
    });

    it('leaves the settings of a service that left the catalogue to the server', async () => {
      const deps = makeDeps();
      await register(deps).call('manifest_guardrail_update', {
        connection: 'Old',
        settings: { anything: 'x' },
      });
      expect(deps.guardrails.update).toHaveBeenCalledWith(
        TENANT,
        'g-4',
        expect.objectContaining({ settings: expect.objectContaining({ anything: 'x' }) }),
      );
    });

    it('refuses a connection the account does not have', async () => {
      const deps = makeDeps();
      const res = await register(deps).call('manifest_guardrail_update', {
        connection: 'nope',
        name: 'x',
      });
      expect(res.error).toBe(true);
      expect(res.text).toContain('No connection "nope"');
      expect(deps.guardrails.update).not.toHaveBeenCalled();
    });
  });

  describe('manifest_guardrail_remove', () => {
    it('removes the named connection', async () => {
      const deps = makeDeps();
      const res = await register(deps).call('manifest_guardrail_remove', { connection: 'PII' });
      expect(res.data).toEqual({ ok: true, removed: { id: 'g-2', name: 'PII' } });
      expect(deps.guardrails.remove).toHaveBeenCalledWith(TENANT, 'g-2');
    });

    it('answers why a connection a workflow uses is kept', async () => {
      const deps = makeDeps();
      deps.guardrails.remove.mockRejectedValueOnce(
        new ConflictException('"Llama Guard" is used by the workflow of demo'),
      );
      const res = await register(deps).call('manifest_guardrail_remove', { connection: 'g-1' });
      expect(res).toMatchObject({
        error: true,
        text: '"Llama Guard" is used by the workflow of demo',
      });
    });
  });

  describe('manifest_guardrail_test', () => {
    it('checks the text with the connection, after the plan gate', async () => {
      const deps = makeDeps();
      const res = await register(deps).call('manifest_guardrail_test', {
        connection: 'Decider',
        text: 'Is this a refund request?',
        phase: 'response',
        question: 'Does it ask for money back?',
      });
      expect(res.data).toEqual(TEST_RESULT);
      expect(deps.serviceGate.assertAllowed).toHaveBeenCalledWith({
        tenantId: TENANT,
        userId: 'user-1',
      });
      expect(deps.guardrailChecks.test).toHaveBeenCalledWith(TENANT, 'g-3', {
        text: 'Is this a refund request?',
        phase: 'response',
        question: 'Does it ask for money back?',
      });
    });

    it('stops at the plan gate: the service is not called', async () => {
      const deps = makeDeps();
      deps.serviceGate.assertAllowed.mockRejectedValueOnce(
        new HttpException('[Manifest M204] Subscription required', 402),
      );
      const res = await register(deps).call('manifest_guardrail_test', {
        connection: 'PII',
        text: 'hello',
      });
      expect(res).toMatchObject({ error: true, text: '[Manifest M204] Subscription required' });
      expect(deps.guardrails.list).not.toHaveBeenCalled();
      expect(deps.guardrailChecks.test).not.toHaveBeenCalled();
    });
  });
});
