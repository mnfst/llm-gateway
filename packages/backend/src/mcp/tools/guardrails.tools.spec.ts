import { McpServer } from '@modelcontextprotocol/server';
import { GUARDRAIL_PROVIDERS, type GuardrailConnection } from 'manifest-shared';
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
const READ_ONLY: McpOperator = { ...READ_WRITE, scopes: new Set(['mcp:read']) };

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

const names = (data: { connections: { name: string }[] }) => data.connections.map((c) => c.name);

describe('guardrail tools', () => {
  it('registers the read tools for a read-only token and the write tools with mcp:write', () => {
    expect([...register(makeDeps(), READ_ONLY).tools.keys()]).toEqual([
      'manifest_guardrail_list',
      'manifest_guardrail_catalog',
    ]);
    expect([...register(makeDeps()).tools.keys()]).toEqual([
      'manifest_guardrail_list',
      'manifest_guardrail_catalog',
      'manifest_guardrail_connect',
      'manifest_guardrail_update',
      'manifest_guardrail_remove',
      'manifest_guardrail_test',
    ]);
  });

  describe('manifest_guardrail_list', () => {
    it('lists every connection of the tenant with its kind and no secret', async () => {
      const deps = makeDeps();
      const res = await register(deps).call('manifest_guardrail_list');
      expect(deps.guardrails.list).toHaveBeenCalledWith(TENANT);
      expect(res.data.connections).toHaveLength(4);
      expect(res.data.connections[0]).toEqual({ ...LLAMA, kind: 'guardrail' });
      expect(res.data.connections[2]).toMatchObject({ name: 'Decider', kind: 'decision' });
      expect(res.text).not.toContain('api_key_encrypted');
    });

    it('filters by kind and by category', async () => {
      const { call } = register(makeDeps());
      expect(names((await call('manifest_guardrail_list', { kind: 'decision' })).data)).toEqual([
        'Decider',
      ]);
      expect(names((await call('manifest_guardrail_list', { kind: 'guardrail' })).data)).toEqual([
        'Llama Guard',
        'PII',
        'Old',
      ]);
      expect(
        names((await call('manifest_guardrail_list', { category: 'data_protection' })).data),
      ).toEqual(['PII']);
      expect(
        names(
          (await call('manifest_guardrail_list', { kind: 'guardrail', category: 'decision' })).data,
        ),
      ).toEqual([]);
    });
  });

  describe('manifest_guardrail_catalog', () => {
    it('lists every service with its kind and the settings it needs', async () => {
      const { call } = register(makeDeps());
      const { data } = await call('manifest_guardrail_catalog');
      expect(data.services).toHaveLength(GUARDRAIL_PROVIDERS.length);
      const presidio = data.services.find((s: { id: string }) => s.id === 'presidio');
      expect(presidio).toMatchObject({ kind: 'guardrail', apiKey: 'none', returns: 'entities' });
      expect(presidio.fields[0]).toMatchObject({ key: 'baseUrl', required: true });
      expect(data.categories.map((c: { id: string }) => c.id)).toContain('prompt_injection');
    });

    it('filters by kind', async () => {
      const { call } = register(makeDeps());
      const { data } = await call('manifest_guardrail_catalog', { kind: 'decision' });
      expect(data.services.length).toBeGreaterThan(0);
      expect(data.services.every((s: { kind: string }) => s.kind === 'decision')).toBe(true);
    });
  });

  describe('manifest_guardrail_connect', () => {
    it('creates the connection through the service the REST route calls', async () => {
      const deps = makeDeps();
      const res = await register(deps).call('manifest_guardrail_connect', {
        service: 'llama_guard',
        name: 'Llama Guard',
        settings: { model: 'llama-guard' },
        api_key: 'gsk_secret',
      });
      expect(res.data).toEqual(LLAMA);
      expect(res.text).not.toContain('gsk_secret');
      expect(deps.guardrails.create).toHaveBeenCalledWith(TENANT, {
        provider: 'llama_guard',
        name: 'Llama Guard',
        settings: { model: 'llama-guard' },
        api_key: 'gsk_secret',
      });
    });

    it('sends no key and empty settings when none is given', async () => {
      const deps = makeDeps();
      await register(deps).call('manifest_guardrail_connect', { service: 'presidio', name: 'PII' });
      expect(deps.guardrails.create).toHaveBeenCalledWith(TENANT, {
        provider: 'presidio',
        name: 'PII',
        settings: {},
      });
    });

    it('refuses a setting the service does not have, before anything is created', async () => {
      const deps = makeDeps();
      const res = await register(deps).call('manifest_guardrail_connect', {
        service: 'presidio',
        name: 'PII',
        settings: { baseurl: 'http://localhost:5002' },
      });
      expect(res).toMatchObject({
        error: true,
        text: 'Presidio has no setting "baseurl". Its settings: baseUrl, language, scoreThreshold.',
      });
      expect(deps.guardrails.create).not.toHaveBeenCalled();
    });

    it('answers what is wrong with the settings', async () => {
      const deps = makeDeps();
      deps.guardrails.create.mockRejectedValueOnce(new Error('Analyzer URL is required'));
      const res = await register(deps).call('manifest_guardrail_connect', {
        service: 'presidio',
        name: 'PII',
      });
      expect(res).toMatchObject({ error: true, text: 'Analyzer URL is required' });
    });
  });
});
