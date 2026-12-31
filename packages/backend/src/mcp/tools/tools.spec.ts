import { McpServer } from '@modelcontextprotocol/server';
import { QueryFailedError } from 'typeorm';
import { McpOperator } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { TAG_FILTERS_SCHEMA, registerAgentTools } from './agents.tools';
import { registerEnvironmentTools, registerGuideTool } from './environment.tools';
import { registerIdentityTools } from './identity.tools';
import { registerTagTools } from './tags.tools';
import { registerListViewTools } from './list-views.tools';
import { registerPageLayoutTools } from './page-layouts.tools';
import { registerModelTools } from './models.tools';
import { registerStoreTools } from './store.tools';
import { registerProviderTools } from './providers.tools';
import { registerRequestTools } from './requests.tools';
import { registerRoutingTools } from './routing.tools';
import { RouteTestService } from '../../routing/route-test/route-test.service';

// The tool files read the server origin from the auth instance, which is
// ESM-only and cannot be required by Jest on Node 22. The origin is all they use.
jest.mock('../../auth/auth.instance', () => ({ authOrigin: 'http://localhost:3001' }));

type Handler = (args: Record<string, unknown>, ctx?: unknown) => Promise<unknown>;

function capture(): { server: McpServer; tools: Map<string, Handler> } {
  const tools = new Map<string, Handler>();
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => {
      tools.set(name, handler);
    },
  } as unknown as McpServer;
  return { server, tools };
}

const TENANT = 'tenant-1';
const AGENT = { id: 'agent-1', tenant_id: TENANT, name: 'demo', autofix_enabled: null };
const CONNECTION = {
  id: 'conn-1',
  provider: 'openai',
  auth_type: 'api_key',
  label: 'default',
  priority: 0,
  region: null,
  is_active: true,
  key_prefix: 'sk-',
  cached_models: [{ id: 'gpt-4o' }],
  models_fetched_at: '2026-01-01',
  connected_at: '2026-01-01',
  tenant_id: TENANT,
};

const STORE_MODEL = {
  kind: 'model',
  id: 'openai/gpt-4o',
  name: 'GPT-4o',
  maker: 'openai',
  maker_name: 'OpenAI',
  active: true,
  context_window: 128_000,
  features: ['tools'],
  offers: [{ provider: 'openai', auth_type: 'api_key', input_price: 2.5, connections: [] }],
};

const LIST_VIEW = {
  list: 'keys',
  customized: false,
  columns: [{ id: 'key', label: 'Key' }],
  hidden: [],
  saved: null,
};

const PAGE_LAYOUT = {
  page: 'overview',
  customized: false,
  columns: 12,
  blocks: [{ id: 'stats', label: 'Reliability figures', span: 12 }],
  hidden: [],
  saved: null,
};

function makeDeps(): McpToolDeps {
  const chainable = {
    insert: jest.fn().mockReturnThis(),
    into: jest.fn().mockReturnThis(),
    values: jest.fn().mockReturnThis(),
    orIgnore: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue(undefined),
  };
  const deps: McpToolDeps = {
    dataSource: {} as never,
    tenantCache: {} as never,
    cacheManager: { del: jest.fn().mockResolvedValue(undefined) } as never,
    agentListCache: { invalidate: jest.fn().mockResolvedValue(undefined) } as never,
    eventBus: { emit: jest.fn() } as never,
    recording: { isRecording: jest.fn().mockResolvedValue(true) } as never,
    timeseries: {
      getAgentList: jest.fn().mockResolvedValue([
        {
          agent_name: 'demo',
          sparkline: [1, 2],
          tags: { team: 'growth' },
        },
      ]),
    } as never,
    lifecycle: {
      findAgentInfo: jest.fn().mockResolvedValue({
        agent_name: 'demo',
        display_name: 'Demo',
        agent_category: 'coding',
        agent_platform: 'codex',
        tags: { team: 'growth' },
      }),
      updateKey: jest.fn().mockImplementation(async (_t, _a, changes) => ({
        tags: changes.tags ?? { team: 'growth' },
        tagsChanged: changes.tags !== undefined,
      })),
      deleteAgent: jest.fn().mockResolvedValue(undefined),
    } as never,
    apiKeys: {
      onboardAgent: jest
        .fn()
        .mockImplementation(async (params: { tags?: Record<string, string> }) => ({
          tenantId: TENANT,
          agentId: 'agent-1',
          apiKey: 'k',
          tags: params.tags ?? {},
        })),
      getKeyForAgent: jest.fn().mockResolvedValue({ keyPrefix: 'p', fullKey: 'full' }),
      rotateKey: jest.fn().mockResolvedValue({ apiKey: 'r' }),
    } as never,
    autofixStats: { recordAutofixConsent: jest.fn().mockResolvedValue(undefined) } as never,
    messages: {
      getMessages: jest
        .fn()
        .mockResolvedValue({ items: [{ id: 'm' }], next_cursor: 'c', total_count: 1 }),
    } as never,
    providers: {
      getProviders: jest.fn().mockResolvedValue([CONNECTION]),
      enableAllProvidersForAgent: jest.fn().mockResolvedValue(undefined),
      upsertProvider: jest.fn().mockResolvedValue({ provider: CONNECTION, isNew: true }),
      removeProvider: jest.fn().mockResolvedValue({ notifications: ['n'] }),
      recalculateTiers: jest.fn().mockResolvedValue(undefined),
    } as never,
    tiers: {
      getTiers: jest.fn().mockResolvedValue([
        {
          tier: 'default',
          override_route: { provider: 'openai', authType: 'api_key', model: 'gpt-4o' },
          fallback_routes: [],
        },
      ]),
      hasRoutableTier: jest.fn().mockResolvedValue(true),
      getFallbacks: jest.fn().mockResolvedValue([]),
      setFallbacks: jest.fn().mockResolvedValue([]),
      clearFallbacks: jest.fn().mockResolvedValue(undefined),
      setOverride: jest.fn().mockResolvedValue({}),
    } as never,
    specificity: { getAssignments: jest.fn().mockResolvedValue([]) } as never,
    resolveAgent: {
      resolve: jest.fn().mockResolvedValue(AGENT),
    } as never,
    headerTiers: {
      list: jest.fn().mockResolvedValue([{ id: 'h1', name: 'tier' }]),
      create: jest.fn().mockResolvedValue({ id: 'h1', name: 'tier' }),
      setOverride: jest.fn().mockResolvedValue({}),
      setFallbacks: jest.fn().mockResolvedValue([]),
      clearFallbacks: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(undefined),
    } as never,
    customProviders: {
      list: jest
        .fn()
        .mockResolvedValue([{ id: 'c1', name: 'cp', alias: 'cp', base_url: 'http://x' }]),
      create: jest.fn().mockResolvedValue({ id: 'c1', name: 'cp', alias: 'cp' }),
      remove: jest.fn().mockResolvedValue(undefined),
      probeModels: jest.fn().mockResolvedValue([{ model_name: 'm' }]),
    } as never,
    autofix: { resolveEnabled: jest.fn().mockReturnValue(true) } as never,
    routeModelParams: {
      get: jest.fn().mockResolvedValue({ tier: 'default', params: [] }),
      update: jest.fn().mockResolvedValue({ tier: 'default', params: [] }),
    } as never,
    modelDiscovery: {
      getModelsForAgent: jest
        .fn()
        .mockResolvedValue([
          { id: 'gpt-4o', provider: 'openai', displayName: 'GPT-4o', authType: 'api_key' },
        ]),
      discoverModels: jest.fn().mockResolvedValue(undefined),
      refreshProvider: jest.fn().mockResolvedValue({ ok: true, model_count: 1 }),
      discoverAllForAgent: jest.fn().mockResolvedValue(undefined),
    } as never,
    pricingSync: {
      getAll: jest.fn().mockReturnValue(new Map([['gpt-4o', { input: 1, output: 2 }]])),
    } as never,
    modelPrices: {
      getAll: jest.fn().mockReturnValue({
        models: [
          {
            model_name: 'gpt-4o',
            provider: 'OpenAI',
            input_price_per_million: 1,
            output_price_per_million: 2,
            display_name: 'GPT-4o',
            validated: true,
          },
        ],
        lastSyncedAt: null,
      }),
    } as never,
    // The connections the agent routes through (active + enabled on it).
    tenantProviderRepo: {
      find: jest.fn().mockResolvedValue([{ ...CONNECTION, api_key_encrypted: 'enc' }]),
    } as never,
    agentEnabledProviderRepo: {
      find: jest.fn().mockResolvedValue([{ agent_id: 'agent-1', tenant_provider_id: 'conn-1' }]),
      createQueryBuilder: jest.fn().mockReturnValue(chainable),
      delete: jest.fn().mockResolvedValue(undefined),
    } as never,
    agentRepo: { update: jest.fn().mockResolvedValue(undefined) } as never,
    tenantTags: {
      list: jest.fn().mockResolvedValue([
        {
          name: 'project',
          values: [{ value: 'website', key_count: 1, last_seen_at: '2026-12-14T00:00:00.000Z' }],
        },
      ]),
    } as never,
    store: {
      listModels: jest.fn().mockResolvedValue([STORE_MODEL]),
      findModel: jest.fn(async (_tenant: string, id: string) =>
        id === STORE_MODEL.id ? STORE_MODEL : null,
      ),
    } as never,
    connectionRemoval: {
      remove: jest.fn().mockResolvedValue({ changes: [], undo: null }),
    } as never,
    modelSelection: {
      read: jest.fn(async (_tenant: string, id: string) =>
        id === 'conn-1' ? { connection_id: id, all: false, models: [] } : null,
      ),
      apply: jest.fn().mockResolvedValue({ changes: [], undo: null }),
    } as never,
    modelUses: { read: jest.fn().mockResolvedValue({ uses: [], keys: [], choices: [] }) } as never,
    modelReplace: {
      replace: jest.fn().mockResolvedValue({ applied: false, changes: [] }),
      undo: jest.fn().mockResolvedValue(undefined),
    } as never,
    keyLimits: {
      read: jest.fn().mockResolvedValue({ keys: [{ name: 'demo', allowed: null }], models: [] }),
      apply: jest.fn().mockResolvedValue({ updated: 1, changes: [], undo: null }),
    } as never,
    storeKeys: {
      listKeys: jest.fn(async (_tenant: string, id: string) =>
        id === STORE_MODEL.id ? [{ name: 'demo', can_use: true }] : null,
      ),
    } as never,
    listViews: {
      get: jest.fn().mockResolvedValue(LIST_VIEW),
      apply: jest.fn().mockResolvedValue(LIST_VIEW),
      reset: jest.fn().mockResolvedValue(LIST_VIEW),
    } as never,
    pageLayouts: {
      get: jest.fn().mockResolvedValue(PAGE_LAYOUT),
      apply: jest.fn().mockResolvedValue(PAGE_LAYOUT),
      reset: jest.fn().mockResolvedValue(PAGE_LAYOUT),
    } as never,
    providerCatalog: {
      list: jest.fn(() => ({
        providers: [
          { id: 'acme', name: 'Acme AI', connections: [{ connect: 'compatible' }] },
          { id: 'openai', name: 'OpenAI', connections: [{ connect: 'builtin' }] },
        ],
      })),
    } as never,
    routeTest: undefined as never,
  };
  // The route test runs for real against a mocked fetch, on the listener origin.
  deps.routeTest = new RouteTestService(deps.apiKeys, {
    get: (_path: string, fallback?: unknown) => fallback,
  } as never);
  return deps;
}

const OPERATOR: McpOperator = {
  userId: 'user-1',
  tenantId: TENANT,
  scopes: new Set(['mcp:read', 'mcp:write']),
};

function parse(res: unknown): { data?: unknown; error?: boolean; text: string } {
  const r = res as { content?: { text: string }[]; isError?: boolean };
  const text = r.content?.[0]?.text ?? '';
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = undefined;
  }
  return { data, error: r.isError === true, text };
}

function registerAll(deps: McpToolDeps, operator = OPERATOR) {
  const { server, tools } = capture();
  registerIdentityTools(server, deps, operator);
  registerAgentTools(server, deps, operator);
  registerTagTools(server, deps, operator);
  registerListViewTools(server, deps, operator);
  registerPageLayoutTools(server, deps, operator);
  registerEnvironmentTools(server, deps, operator);
  registerProviderTools(server, deps, operator);
  registerRoutingTools(server, deps, operator);
  registerModelTools(server, deps, operator);
  registerStoreTools(server, deps, operator);
  registerRequestTools(server, deps, operator);
  registerGuideTool(server);
  return tools;
}

interface ToolConfig {
  description?: string;
  inputSchema?: { shape: Record<string, { description?: string }> };
}

/** Every tool's registration config (description + zod input schema), by name. */
function registerConfigs(operator = OPERATOR): Map<string, ToolConfig> {
  const configs = new Map<string, ToolConfig>();
  const server = {
    registerTool: (name: string, config: ToolConfig) => {
      configs.set(name, config);
    },
  } as unknown as McpServer;
  const deps = makeDeps();
  registerIdentityTools(server, deps, operator);
  registerAgentTools(server, deps, operator);
  registerTagTools(server, deps, operator);
  registerListViewTools(server, deps, operator);
  registerPageLayoutTools(server, deps, operator);
  registerEnvironmentTools(server, deps, operator);
  registerProviderTools(server, deps, operator);
  registerRoutingTools(server, deps, operator);
  registerModelTools(server, deps, operator);
  registerStoreTools(server, deps, operator);
  registerRequestTools(server, deps, operator);
  registerGuideTool(server);
  return configs;
}

async function call(tools: Map<string, Handler>, name: string, args: Record<string, unknown> = {}) {
  const handler = tools.get(name);
  if (!handler) throw new Error(`no tool ${name}`);
  return parse(await handler(args));
}

describe('MCP tools', () => {
  describe('agent tools', () => {
    it('lists agents and strips the sparkline', async () => {
      const tools = registerAll(makeDeps());
      const { data } = await call(tools, 'manifest_agent_list', { include_playground: true });
      expect((data as { agents: Record<string, unknown>[] }).agents[0]).not.toHaveProperty(
        'sparkline',
      );
    });

    it('gets one agent', async () => {
      const { data } = await call(registerAll(makeDeps()), 'manifest_agent_get', { agent: 'demo' });
      expect(data).toMatchObject({ agent: { agent_name: 'demo' } });
    });

    it('lists platforms', async () => {
      const { data } = await call(registerAll(makeDeps()), 'manifest_agent_platforms');
      expect((data as { platforms: string[] }).platforms.length).toBeGreaterThan(0);
    });

    it('creates an agent and returns the key', async () => {
      const { data } = await call(registerAll(makeDeps()), 'manifest_agent_create', {
        name: 'My Agent',
        agent_platform: 'codex',
        agent_category: 'automation',
        autofix_enabled: true,
      });
      expect(data).toMatchObject({ agent: { name: 'my-agent' }, apiKey: 'k' });
      expect(data).not.toHaveProperty('notice');
    });

    it('returns the platform it was sent and writes no tag for it', async () => {
      const deps = makeDeps();
      const { data } = await call(registerAll(deps), 'manifest_agent_create', {
        name: 'Plain',
        agent_platform: 'codex',
      });
      expect(data).toMatchObject({
        agent: { agent_platform: 'codex', agent_category: null },
      });
      expect(deps.apiKeys.onboardAgent).toHaveBeenCalledWith(
        expect.objectContaining({ agentPlatform: 'codex', tags: undefined }),
      );
      const bare = await call(registerAll(makeDeps()), 'manifest_agent_create', { name: 'Bare' });
      expect(bare.data).toMatchObject({ agent: { agent_platform: null } });
    });

    it('rejects a reserved name and an empty slug', async () => {
      const tools = registerAll(makeDeps());
      expect((await call(tools, 'manifest_agent_create', { name: 'Playground' })).error).toBe(true);
      expect((await call(tools, 'manifest_agent_create', { name: '!!!' })).error).toBe(true);
    });

    it('rolls back the agent when provider enablement fails, and survives a failed rollback', async () => {
      const deps = makeDeps();
      (deps.providers.enableAllProvidersForAgent as jest.Mock).mockRejectedValueOnce(
        new Error('boom'),
      );
      const first = await call(registerAll(deps), 'manifest_agent_create', { name: 'A' });
      expect(first.error).toBe(true);

      const deps2 = makeDeps();
      (deps2.providers.enableAllProvidersForAgent as jest.Mock).mockRejectedValueOnce(
        new Error('boom'),
      );
      (deps2.lifecycle.deleteAgent as jest.Mock).mockRejectedValueOnce(new Error('cleanup'));
      expect((await call(registerAll(deps2), 'manifest_agent_create', { name: 'B' })).error).toBe(
        true,
      );
    });

    it('renames / retypes and rejects the reserved slug', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const ok = await call(tools, 'manifest_agent_update', {
        agent: 'demo',
        name: 'Renamed',
        agent_category: 'coding',
        agent_platform: 'openai-sdk',
      });
      expect(ok.error).toBeFalsy();
      expect(deps.lifecycle.updateKey).toHaveBeenCalledWith(TENANT, 'demo', {
        rename: { name: 'renamed', displayName: 'Renamed' },
        agent_category: 'coding',
        agent_platform: 'openai-sdk',
      });
      expect(
        (await call(tools, 'manifest_agent_update', { agent: 'demo', name: 'Playground' })).error,
      ).toBe(true);
      expect(
        (await call(tools, 'manifest_agent_update', { agent: 'demo', name: '!!!' })).error,
      ).toBe(true);
      // Nothing to change: no write at all.
      const nothing = await call(tools, 'manifest_agent_update', { agent: 'demo' });
      expect(nothing.data).toEqual({ updated: 'demo' });
      expect(deps.lifecycle.updateKey).toHaveBeenCalledTimes(1);
    });

    it('deletes, rotates, and shows a key', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      expect((await call(tools, 'manifest_agent_delete', { agent: 'demo' })).error).toBeFalsy();
      expect((await call(tools, 'manifest_agent_rotate_key', { agent: 'demo' })).error).toBeFalsy();
      const show = await call(tools, 'manifest_agent_key_show', { agent: 'demo' });
      expect(show.data).toMatchObject({ apiKey: 'full' });
      (deps.lifecycle.findAgentInfo as jest.Mock).mockResolvedValueOnce(null);
      expect((await call(tools, 'manifest_agent_key_show', { agent: 'x' })).error).toBe(true);
      (deps.lifecycle.findAgentInfo as jest.Mock).mockResolvedValueOnce(null);
      expect((await call(tools, 'manifest_agent_rotate_key', { agent: 'x' })).error).toBe(true);
    });

    it('hides write tools from a read-only token', () => {
      const tools = registerAll(makeDeps(), { ...OPERATOR, scopes: new Set(['mcp:read']) });
      expect(tools.has('manifest_agent_list')).toBe(true);
      expect(tools.has('manifest_agent_create')).toBe(false);
    });
  });

  describe('tags (S3)', () => {
    it('lists and gets keys with their tags', async () => {
      const tools = registerAll(makeDeps());
      const list = await call(tools, 'manifest_agent_list');
      const listed = (list.data as { agents: Record<string, unknown>[] }).agents[0];
      expect(listed).toMatchObject({ tags: { team: 'growth' } });
      const get = await call(tools, 'manifest_agent_get', { agent: 'demo' });
      expect(get.data).toMatchObject({ agent: { tags: { team: 'growth' } } });
    });

    it('creates a key with tags and returns them', async () => {
      const deps = makeDeps();
      const res = await call(registerAll(deps), 'manifest_agent_create', {
        name: 'Tagged',
        tags: { project: 'weflayr', client: 'Acme Corp' },
      });
      expect(res.error).toBe(false);
      expect(res.data).toMatchObject({
        agent: { name: 'tagged', tags: { project: 'weflayr', client: 'Acme Corp' } },
      });
      expect(deps.apiKeys.onboardAgent).toHaveBeenCalledWith(
        expect.objectContaining({ tags: { project: 'weflayr', client: 'Acme Corp' } }),
      );
    });

    it('refuses a bad tag name or a tag past the ceiling on create, before any write', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const bad = await call(tools, 'manifest_agent_create', {
        name: 'x',
        tags: { 'my project': 'a' },
      });
      expect(bad.error).toBe(true);
      expect(bad.text).toBe('The tag name "my project" contains a space.');
      const over = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`n${i}`, 'v']));
      const tooMany = await call(tools, 'manifest_agent_create', { name: 'x', tags: over });
      expect(tooMany.error).toBe(true);
      expect(tooMany.text).toBe('A key holds at most 100 tags, and this one would hold 101.');
      expect(deps.apiKeys.onboardAgent).not.toHaveBeenCalled();
    });

    it('renames and sets tags in one write', async () => {
      const deps = makeDeps();
      const res = await call(registerAll(deps), 'manifest_agent_update', {
        agent: 'demo',
        name: 'Demo Two',
        tags: { env: 'prod', project: 'demo' },
      });
      expect(res.error).toBe(false);
      expect(deps.lifecycle.updateKey).toHaveBeenCalledTimes(1);
      expect(deps.lifecycle.updateKey).toHaveBeenCalledWith(TENANT, 'demo', {
        rename: { name: 'demo-two', displayName: 'Demo Two' },
        tags: { env: 'prod', project: 'demo' },
      });
      expect(res.data).toEqual({
        updated: 'demo-two',
        previous_name: 'demo',
        tags: { env: 'prod', project: 'demo' },
        tags_changed: true,
      });
    });

    it('changes the platform alone and answers no tags', async () => {
      const deps = makeDeps();
      const res = await call(registerAll(deps), 'manifest_agent_update', {
        agent: 'demo',
        agent_platform: 'codex',
      });
      expect(deps.lifecycle.updateKey).toHaveBeenCalledWith(TENANT, 'demo', {
        agent_platform: 'codex',
      });
      expect(res.data).toEqual({ updated: 'demo' });
    });

    it('sets tags alone on the named key, and leaves them alone without tags', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const res = await call(tools, 'manifest_agent_update', {
        agent: 'demo',
        tags: { env: 'prod' },
      });
      expect(res.data).toMatchObject({ tags: { env: 'prod' } });
      expect(deps.lifecycle.updateKey).toHaveBeenCalledWith(TENANT, 'demo', {
        tags: { env: 'prod' },
      });
      const plain = await call(tools, 'manifest_agent_update', { agent: 'demo', name: 'Other' });
      expect(plain.data).toEqual({ updated: 'other', previous_name: 'demo' });
      expect(deps.lifecycle.updateKey).toHaveBeenLastCalledWith(TENANT, 'demo', {
        rename: { name: 'other', displayName: 'Other' },
      });
    });

    it('refuses invalid tags on update before renaming', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const bad = await call(tools, 'manifest_agent_update', {
        agent: 'demo',
        name: 'New',
        tags: { Project: 'x' },
      });
      expect(bad.error).toBe(true);
      expect(bad.text).toBe('The tag name "Project" has uppercase letters, use lowercase.');
      const comma = await call(tools, 'manifest_agent_update', {
        agent: 'demo',
        tags: { project: 'a,b' },
      });
      expect(comma.error).toBe(true);
      expect(comma.text).toBe('The value of "project" contains a comma.');
      expect(deps.lifecycle.updateKey).not.toHaveBeenCalled();
    });

    it('surfaces the save rule error of the service', async () => {
      const deps = makeDeps();
      (deps.lifecycle.updateKey as jest.Mock).mockRejectedValueOnce(
        new Error('Key "demo" would hold 101 tags. A key holds at most 100.'),
      );
      const res = await call(registerAll(deps), 'manifest_agent_update', {
        agent: 'demo',
        tags: { project: 'demo' },
      });
      expect(res.error).toBe(true);
      expect(res.text).toBe('Key "demo" would hold 101 tags. A key holds at most 100.');
    });

    it('adds and removes tags without replacing the others (set_tags / unset_tags)', async () => {
      const deps = makeDeps();
      (deps.lifecycle.updateKey as jest.Mock).mockResolvedValueOnce({
        tags: { team: 'growth', env: 'prod' },
        tagsChanged: true,
      });
      const res = await call(registerAll(deps), 'manifest_agent_update', {
        agent: 'demo',
        set_tags: { env: 'prod' },
        unset_tags: ['client'],
      });
      expect(deps.lifecycle.updateKey).toHaveBeenCalledWith(TENANT, 'demo', {
        setTags: { env: 'prod' },
        unsetTags: ['client'],
      });
      expect(res.data).toEqual({
        updated: 'demo',
        tags: { team: 'growth', env: 'prod' },
        tags_changed: true,
      });
    });

    it('refuses a bad set_tags value or unset_tags name before any write', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const badSet = await call(tools, 'manifest_agent_update', {
        agent: 'demo',
        set_tags: { project: 'web\u200bsite' },
      });
      expect(badSet.text).toBe('The value of "project" contains an invisible character.');
      const badUnset = await call(tools, 'manifest_agent_update', {
        agent: 'demo',
        unset_tags: ['Team'],
      });
      expect(badUnset.text).toBe('The tag name "Team" has uppercase letters, use lowercase.');
      expect(deps.lifecycle.updateKey).not.toHaveBeenCalled();
    });

    it('answers "not found" for an unknown key instead of claiming an update', async () => {
      const deps = makeDeps();
      (deps.lifecycle.findAgentInfo as jest.Mock).mockResolvedValueOnce(null);
      const res = await call(registerAll(deps), 'manifest_agent_update', {
        agent: 'does-not-exist',
        tags: { a: 'b' },
      });
      expect(res).toMatchObject({ error: true, text: 'Key "does-not-exist" not found' });
      expect(deps.lifecycle.updateKey).not.toHaveBeenCalled();
      // A read-only token never sees the write tools at all.
      const readOnly = registerAll(makeDeps(), { ...OPERATOR, scopes: new Set(['mcp:read']) });
      expect(readOnly.has('manifest_agent_update')).toBe(false);
      expect(readOnly.has('manifest_agent_create')).toBe(false);
    });

    it('answers a sentence when the key name is taken on create', async () => {
      const deps = makeDeps();
      (deps.apiKeys.onboardAgent as jest.Mock).mockRejectedValueOnce(
        new QueryFailedError(
          'INSERT',
          [],
          new Error('duplicate key value violates unique constraint "UQ_agents_tenant_name_live"'),
        ),
      );
      const res = await call(registerAll(deps), 'manifest_agent_create', { name: 'Demo' });
      expect(res).toMatchObject({ error: true, text: 'A key named "demo" already exists' });
      const other = makeDeps();
      (other.apiKeys.onboardAgent as jest.Mock).mockRejectedValueOnce(new Error('db down'));
      const failed = await call(registerAll(other), 'manifest_agent_create', { name: 'Demo' });
      expect(failed).toMatchObject({ error: true, text: 'db down' });
    });

    it('lists the workspace tags for a read-only token', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps, { ...OPERATOR, scopes: new Set(['mcp:read']) });
      const res = await call(tools, 'manifest_tag_list');
      expect(deps.tenantTags.list).toHaveBeenCalledWith(TENANT);
      expect(res.data).toEqual({
        tags: [
          {
            name: 'project',
            values: [{ value: 'website', key_count: 1, last_seen_at: '2026-12-14T00:00:00.000Z' }],
          },
        ],
      });
      const failing = makeDeps();
      (failing.tenantTags.list as jest.Mock).mockRejectedValueOnce(new Error('db down'));
      expect((await call(registerAll(failing), 'manifest_tag_list')).text).toBe('db down');
    });

    it('reads the columns of a list for a read-only token, which cannot change them', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps, { ...OPERATOR, scopes: new Set(['mcp:read']) });
      const res = await call(tools, 'manifest_list_view_get', { list: 'keys' });
      expect(deps.listViews.get).toHaveBeenCalledWith(TENANT, 'keys');
      expect(res.data).toEqual(LIST_VIEW);
      expect(tools.has('manifest_list_view_update')).toBe(false);
    });

    it('changes the columns of a list through the list view service', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const hidden = await call(tools, 'manifest_list_view_update', {
        list: 'keys',
        action: 'hide',
        column: 'workflow',
      });
      expect(deps.listViews.apply).toHaveBeenCalledWith(TENANT, 'keys', {
        action: 'hide',
        column: 'workflow',
      });
      expect(hidden.data).toEqual(LIST_VIEW);
      await call(tools, 'manifest_list_view_update', {
        list: 'requests',
        action: 'move',
        column: 'team',
        after: 'status',
      });
      expect(deps.listViews.apply).toHaveBeenLastCalledWith(TENANT, 'requests', {
        action: 'move',
        column: 'team',
        after: 'status',
      });
      await call(tools, 'manifest_list_view_update', { list: 'keys', action: 'reset' });
      expect(deps.listViews.reset).toHaveBeenCalledWith(TENANT, 'keys');
    });

    it('answers a sentence when a change names no column or the service refuses it', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const missing = await call(tools, 'manifest_list_view_update', {
        list: 'keys',
        action: 'hide',
      });
      expect(missing).toMatchObject({ error: true, text: 'The "hide" action needs a column.' });
      expect(deps.listViews.apply).not.toHaveBeenCalled();
      (deps.listViews.apply as jest.Mock).mockRejectedValueOnce(new Error('No such column.'));
      const refused = await call(tools, 'manifest_list_view_update', {
        list: 'keys',
        action: 'show',
        column: 'nope',
      });
      expect(refused).toMatchObject({ error: true, text: 'No such column.' });
    });

    it('reads the layout of a page for a read-only token, which cannot change it', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps, { ...OPERATOR, scopes: new Set(['mcp:read']) });
      const res = await call(tools, 'manifest_page_layout_get', { page: 'overview' });
      expect(deps.pageLayouts.get).toHaveBeenCalledWith(TENANT, 'overview');
      expect(res.data).toEqual(PAGE_LAYOUT);
      expect(tools.has('manifest_page_layout_update')).toBe(false);
    });

    it('changes the layout of a page through the page layout service', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const resized = await call(tools, 'manifest_page_layout_update', {
        page: 'overview',
        action: 'resize',
        block: 'chart',
        span: 6,
      });
      expect(deps.pageLayouts.apply).toHaveBeenCalledWith(TENANT, 'overview', {
        action: 'resize',
        block: 'chart',
        span: 6,
      });
      expect(resized.data).toEqual(PAGE_LAYOUT);
      await call(tools, 'manifest_page_layout_update', {
        page: 'overview',
        action: 'move',
        block: 'Keys',
        after: 'stats',
      });
      expect(deps.pageLayouts.apply).toHaveBeenLastCalledWith(TENANT, 'overview', {
        action: 'move',
        block: 'Keys',
        after: 'stats',
      });
      await call(tools, 'manifest_page_layout_update', { page: 'overview', action: 'reset' });
      expect(deps.pageLayouts.reset).toHaveBeenCalledWith(TENANT, 'overview');
    });

    it('answers a sentence when a layout change names no block or the service refuses it', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const missing = await call(tools, 'manifest_page_layout_update', {
        page: 'overview',
        action: 'hide',
      });
      expect(missing).toMatchObject({ error: true, text: 'The "hide" action needs a block.' });
      expect(deps.pageLayouts.apply).not.toHaveBeenCalled();
      (deps.pageLayouts.apply as jest.Mock).mockRejectedValueOnce(new Error('No such block.'));
      const refused = await call(tools, 'manifest_page_layout_update', {
        page: 'overview',
        action: 'show',
        block: 'nope',
      });
      expect(refused).toMatchObject({ error: true, text: 'No such block.' });
    });

    it('tells an agent how a page is laid out', () => {
      const configs = registerConfigs();
      for (const name of ['manifest_page_layout_get', 'manifest_page_layout_update']) {
        const description = configs.get(name)!.description!;
        expect(description).toContain('grid of 12 columns');
        expect(description).toContain('reading order');
        expect(description).toContain('as tall as its content');
      }
      const update = configs.get('manifest_page_layout_update')!;
      expect(update.description).toContain('whole workspace');
      expect(update.inputSchema!.shape['span']?.description).toContain(
        'the width in columns out of 12',
      );
    });

    it('describes tags on the agent tools and no tool uses the dashboard word for a key', () => {
      // Built from parts so that a grep of src/mcp for the word stays empty (S1-M3).
      const dashboardWord = ['har', 'ness'].join('');
      const configs = registerConfigs();
      expect(configs.get('manifest_tag_list')?.description).toContain('tag');
      expect(configs.get('manifest_agent_update')?.description).toContain('use set_tags');
      const update = configs.get('manifest_agent_update')!.inputSchema!.shape;
      expect(update['set_tags']?.description).toContain('leaves the others');
      expect(update['unset_tags']?.description).toContain('Removes tags by name');
      expect(update['tags']?.description).toContain('Replaces every tag of the key');
      expect(update).not.toHaveProperty('allowed_tags');
      expect(
        configs.get('manifest_agent_create')!.inputSchema!.shape['tags']?.description,
      ).toContain('name: value');
      for (const [name, config] of configs) {
        expect(`${name} ${config.description ?? ''}`.toLowerCase()).not.toContain(dashboardWord);
      }
    });
  });

  describe('connection (C16)', () => {
    it('describes connection and leaves the former names undescribed', () => {
      const configs = registerConfigs();
      const formerNames: Record<string, string> = {
        manifest_provider_connect: 'label',
        manifest_provider_disconnect: 'label',
        manifest_agent_provider_enable: 'label',
        manifest_agent_provider_disable: 'label',
        manifest_agent_configure: 'key_label',
      };
      for (const [tool, former] of Object.entries(formerNames)) {
        const shape = configs.get(tool)!.inputSchema!.shape;
        expect(shape['connection']?.description).toBe(
          'Name of the provider connection, for example Work.',
        );
        expect(shape[former]).toBeDefined();
        expect(shape[former]?.description).toBeUndefined();
      }
    });

    it('enables a new connection on every agent only with all_agents or from the Playground', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const accessOf = (n: number) => (deps.providers.upsertProvider as jest.Mock).mock.calls[n][9];

      await call(tools, 'manifest_provider_connect', { provider: 'openai', agent: 'demo' });
      expect(accessOf(0)).toEqual({ enableForAllAgents: false });

      await call(tools, 'manifest_provider_connect', {
        provider: 'openai',
        agent: 'demo',
        all_agents: true,
      });
      expect(accessOf(1)).toEqual({ enableForAllAgents: true });

      (deps.resolveAgent.resolve as jest.Mock).mockResolvedValueOnce({
        ...AGENT,
        is_playground: true,
      });
      await call(tools, 'manifest_provider_connect', { provider: 'openai', agent: 'Playground' });
      expect(accessOf(2)).toEqual({ enableForAllAgents: true });
    });

    it('passes connection, or the former tag, to connect and disconnect', async () => {
      for (const args of [{ connection: 'Work' }, { label: 'Work' }]) {
        const deps = makeDeps();
        const tools = registerAll(deps);
        await call(tools, 'manifest_provider_connect', {
          provider: 'openai',
          agent: 'demo',
          ...args,
        });
        expect(deps.providers.upsertProvider).toHaveBeenCalledWith(
          'agent-1',
          TENANT,
          'openai',
          undefined,
          undefined,
          undefined,
          'Work',
          'user-1',
          undefined,
          { enableForAllAgents: false },
        );
        (deps.tenantProviderRepo.find as jest.Mock).mockResolvedValueOnce([
          CONNECTION,
          { ...CONNECTION, id: 'conn-work', label: 'Work' },
        ]);
        const removed = await call(tools, 'manifest_provider_disconnect', {
          provider: 'openai',
          agent: 'demo',
          ...args,
        });
        expect(removed.error).toBeFalsy();
        expect(deps.connectionRemoval.remove).toHaveBeenCalledWith(
          TENANT,
          'conn-work',
          { replace_with: undefined, without_replacement: undefined },
          'user-1',
        );
      }
    });

    it('removes the one connection it can name, with what replaces its uses', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const find = deps.tenantProviderRepo.find as jest.Mock;
      const work = { ...CONNECTION, id: 'conn-work', label: 'Work' };
      const sub = { ...CONNECTION, id: 'conn-sub', auth_type: 'subscription' };

      find.mockResolvedValueOnce([]);
      const none = await call(tools, 'manifest_provider_disconnect', { provider: 'openai' });
      expect(none.text).toContain('Provider not found');

      find.mockResolvedValueOnce([CONNECTION, work]);
      const many = await call(tools, 'manifest_provider_disconnect', { provider: 'openai' });
      expect(many.text).toContain('Name the connection: default (api_key), Work (api_key)');

      find.mockResolvedValueOnce([CONNECTION]);
      const missing = await call(tools, 'manifest_provider_disconnect', {
        provider: 'openai',
        connection: 'Gone',
      });
      expect(missing.text).toContain('Provider key not found');

      find.mockResolvedValueOnce([CONNECTION, sub]);
      const res = await call(tools, 'manifest_provider_disconnect', {
        provider: 'openai',
        auth_type: 'subscription',
        replace_with: null,
      });
      expect(JSON.parse(res.text)).toEqual({ ok: true, changes: [], undo: null });
      expect(deps.connectionRemoval.remove).toHaveBeenCalledWith(
        TENANT,
        'conn-sub',
        { replace_with: null, without_replacement: undefined },
        'user-1',
      );
    });

    it('picks the connection by name on enable and disable, with either name', async () => {
      const work = { ...CONNECTION, id: 'conn-work', label: 'Work' };
      for (const args of [{ connection: 'Work' }, { label: 'Work' }]) {
        const deps = makeDeps();
        (deps.providers.getProviders as jest.Mock).mockResolvedValue([CONNECTION, work]);
        (deps.tiers.getTiers as jest.Mock).mockResolvedValue([
          { tier: 'default', override_route: null, fallback_routes: [] },
        ]);
        const tools = registerAll(deps);
        const qb = (deps.agentEnabledProviderRepo.createQueryBuilder as jest.Mock)();
        const enabled = await call(tools, 'manifest_agent_provider_enable', {
          agent: 'demo',
          provider: 'openai',
          ...args,
        });
        expect(enabled.error).toBe(false);
        expect(qb.values).toHaveBeenCalledWith({
          agent_id: 'agent-1',
          tenant_provider_id: 'conn-work',
        });
        const disabled = await call(tools, 'manifest_agent_provider_disable', {
          agent: 'demo',
          provider: 'openai',
          ...args,
        });
        expect(disabled.error).toBe(false);
        expect(deps.agentEnabledProviderRepo.delete).toHaveBeenCalledWith({
          agent_id: 'agent-1',
          tenant_provider_id: 'conn-work',
        });
      }
      const deps = makeDeps();
      const missing = await call(registerAll(deps), 'manifest_agent_provider_enable', {
        agent: 'demo',
        provider: 'openai',
        connection: 'Nope',
      });
      expect(missing.text).toBe('No openai connection matches the given auth type/connection');
    });

    it('routes agent configure to the named connection, with either name', async () => {
      for (const args of [{ connection: 'Work' }, { key_label: 'Work' }]) {
        const deps = makeDeps();
        const tools = registerAll(deps);
        const res = await call(tools, 'manifest_agent_configure', {
          agent: 'demo',
          models: ['gpt-4o'],
          provider: 'openai',
          ...args,
        });
        expect(res.error).toBe(false);
        expect(deps.tiers.setOverride).toHaveBeenCalledWith(
          'agent-1',
          TENANT,
          'default',
          'gpt-4o',
          'openai',
          'api_key',
          'Work',
        );
        await call(tools, 'manifest_agent_configure', {
          agent: 'demo',
          models: ['gpt-4o'],
          provider: 'openai',
          tier: 'tier',
          ...args,
        });
        expect(deps.headerTiers.setOverride).toHaveBeenCalledWith(
          'agent-1',
          TENANT,
          'h1',
          'gpt-4o',
          'openai',
          'api_key',
          'Work',
        );
      }
      const deps = makeDeps();
      const onlyConnection = await call(registerAll(deps), 'manifest_agent_configure', {
        agent: 'demo',
        connection: 'Work',
      });
      expect(onlyConnection.text).toBe('models and provider are required together');
    });

    it('trims connection names and matches them case-insensitively, as REST does', async () => {
      const work = { ...CONNECTION, id: 'conn-work', label: 'Work' };
      const deps = makeDeps();
      (deps.providers.getProviders as jest.Mock).mockResolvedValue([CONNECTION, work]);
      const tools = registerAll(deps);
      const qb = (deps.agentEnabledProviderRepo.createQueryBuilder as jest.Mock)();
      const enabled = await call(tools, 'manifest_agent_provider_enable', {
        agent: 'demo',
        provider: 'openai',
        connection: '  work ',
      });
      expect(enabled.error).toBe(false);
      expect(qb.values).toHaveBeenCalledWith({
        agent_id: 'agent-1',
        tenant_provider_id: 'conn-work',
      });
      await call(tools, 'manifest_provider_connect', {
        provider: 'openai',
        agent: 'demo',
        connection: ' Work ',
      });
      expect(deps.providers.upsertProvider).toHaveBeenCalledWith(
        'agent-1',
        TENANT,
        'openai',
        undefined,
        undefined,
        undefined,
        'Work',
        'user-1',
        undefined,
        { enableForAllAgents: false },
      );
      await call(tools, 'manifest_agent_configure', {
        agent: 'demo',
        models: ['gpt-4o'],
        provider: 'openai',
        key_label: ' Work ',
      });
      expect(deps.tiers.setOverride).toHaveBeenCalledWith(
        'agent-1',
        TENANT,
        'default',
        'gpt-4o',
        'openai',
        'api_key',
        'Work',
      );
    });

    it('refuses an empty connection instead of falling back to the former name', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const message = 'connection must not be empty: name a provider connection, or leave it out.';
      const calls: Array<[string, Record<string, unknown>]> = [
        ['manifest_provider_connect', { provider: 'openai', agent: 'demo', label: 'Work' }],
        ['manifest_provider_disconnect', { provider: 'openai', agent: 'demo', label: 'Work' }],
        ['manifest_agent_provider_enable', { agent: 'demo', provider: 'openai', label: 'Work' }],
        ['manifest_agent_provider_disable', { agent: 'demo', provider: 'openai', label: 'Work' }],
        [
          'manifest_agent_configure',
          { agent: 'demo', models: ['gpt-4o'], provider: 'openai', key_label: 'Work' },
        ],
      ];
      for (const [name, args] of calls) {
        for (const connection of ['', '   ']) {
          const res = await call(tools, name, { ...args, connection });
          expect(res.error).toBe(true);
          expect(res.text).toBe(message);
        }
      }
      expect(deps.providers.upsertProvider).not.toHaveBeenCalled();
      expect(deps.connectionRemoval.remove).not.toHaveBeenCalled();
      expect(deps.tiers.setOverride).not.toHaveBeenCalled();
    });
  });

  describe('provider tools', () => {
    it('lists connections and custom providers', async () => {
      const { data } = await call(registerAll(makeDeps()), 'manifest_provider_list');
      expect(data).toMatchObject({ connections: [{ cached_model_count: 1 }] });
    });

    it('counts a custom connection by the models entered on its custom provider', async () => {
      const deps = makeDeps();
      (deps.providers.getProviders as jest.Mock).mockResolvedValue([
        CONNECTION,
        { ...CONNECTION, id: 'conn-2', provider: 'custom:c1', cached_models: null },
      ]);
      (deps.customProviders.list as jest.Mock).mockResolvedValue([
        {
          id: 'c1',
          name: 'cp',
          alias: 'cp',
          base_url: 'http://x',
          models: [{ model_name: 'a' }, { model_name: 'b' }],
        },
        { id: 'c2', name: 'empty', alias: 'empty', base_url: 'http://y', models: null },
      ]);
      const tools = registerAll(deps);

      const { data } = await call(tools, 'manifest_provider_list');
      expect(data).toMatchObject({
        connections: [{ cached_model_count: 1 }, { cached_model_count: 2 }],
        custom_providers: [{ model_count: 2 }, { model_count: 0 }],
      });

      const refreshed = await call(tools, 'manifest_provider_refresh', { agent: 'demo' });
      expect(refreshed.data).toMatchObject({
        connections: [{ cached_model_count: 1 }, { cached_model_count: 2 }],
      });
    });

    it('counts a connection with no discovery cache as empty', async () => {
      const deps = makeDeps();
      (deps.providers.getProviders as jest.Mock).mockResolvedValue([
        { ...CONNECTION, cached_models: null },
      ]);
      const { data } = await call(registerAll(deps), 'manifest_provider_list');
      expect(data).toMatchObject({ connections: [{ cached_model_count: 0 }] });
    });

    it('returns the catalog', async () => {
      const { data } = await call(registerAll(makeDeps()), 'manifest_provider_catalog');
      const { providers } = data as { providers: Array<{ id: string }> };
      expect(providers.filter((p) => p.id === 'openai')).toHaveLength(1);
      expect(providers).toContainEqual({
        id: 'acme',
        displayName: 'Acme AI',
        authTypes: ['api_key'],
      });
    });

    it('connects a provider only the model catalog knows', async () => {
      const deps = makeDeps();
      await call(registerAll(deps), 'manifest_provider_connect', {
        provider: ' Acme ',
        agent: 'demo',
        api_key: 'acme-key',
      });
      expect((deps.providers.upsertProvider as jest.Mock).mock.calls[0][2]).toBe('acme');
    });

    it('connects a known provider and rejects an unknown one', async () => {
      const tools = registerAll(makeDeps());
      expect(
        (await call(tools, 'manifest_provider_connect', { provider: 'openai', agent: 'demo' }))
          .error,
      ).toBeFalsy();
      expect(
        (await call(tools, 'manifest_provider_connect', { provider: 'nope', agent: 'demo' })).error,
      ).toBe(true);
      // Local-only providers are rejected outside self-hosted installs. Pin the
      // deployment mode so a container marker cannot flip isSelfHosted().
      const previousMode = process.env['MANIFEST_MODE'];
      process.env['MANIFEST_MODE'] = 'cloud';
      try {
        expect(
          (await call(tools, 'manifest_provider_connect', { provider: 'ollama', agent: 'demo' }))
            .error,
        ).toBe(true);
      } finally {
        if (previousMode === undefined) delete process.env['MANIFEST_MODE'];
        else process.env['MANIFEST_MODE'] = previousMode;
      }

      // Discovery failing after the connection is saved still succeeds.
      const discoveryFails = makeDeps();
      (discoveryFails.modelDiscovery.discoverModels as jest.Mock).mockRejectedValueOnce(
        new Error('upstream down'),
      );
      const res = await call(registerAll(discoveryFails), 'manifest_provider_connect', {
        provider: 'openai',
        agent: 'demo',
      });
      expect(res.error).toBeFalsy();
      expect(res.data).toMatchObject({
        models_discovered: false,
        discovery_error: 'upstream down',
      });
    });

    it('disconnects and refreshes', async () => {
      const tools = registerAll(makeDeps());
      expect(
        (await call(tools, 'manifest_provider_disconnect', { provider: 'openai', agent: 'demo' }))
          .error,
      ).toBeFalsy();
      expect(
        (await call(tools, 'manifest_provider_refresh', { agent: 'demo', provider: 'openai' }))
          .error,
      ).toBeFalsy();
      expect((await call(tools, 'manifest_provider_refresh', { agent: 'demo' })).error).toBeFalsy();
    });

    it('reads and chooses the models of a connection', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const read = (id: string) =>
        call(tools, 'manifest_provider_models_get', { connection_id: id });
      expect((await read('conn-1')).data).toMatchObject({ connection_id: 'conn-1' });
      expect((await read('nope')).error).toBeTruthy();

      const update = (args: object) =>
        call(tools, 'manifest_provider_models_update', { connection_id: 'conn-1', ...args });
      expect((await update({ models: ['a'] })).data).toMatchObject({
        connection_id: 'conn-1',
        changes: [],
        undo: null,
      });
      await update({ all: true });
      await update({ deactivate: ['a'] });
      const applied = (deps.modelSelection.apply as jest.Mock).mock.calls.map(([, [c]]) => c);
      expect(applied).toEqual([
        { connection_id: 'conn-1', models: ['a'] },
        { connection_id: 'conn-1', models: null },
        { connection_id: 'conn-1', deactivate: ['a'] },
      ]);
      await update({ deactivate: ['a'], replace_with: 'openai/b' });
      expect((deps.modelSelection.apply as jest.Mock).mock.calls[3].slice(2)).toEqual([
        { replace_with: 'openai/b', without_replacement: undefined },
        expect.anything(),
      ]);
      (deps.modelSelection.apply as jest.Mock).mockClear();
      expect((await update({})).error).toBeTruthy();
      expect((await update({ all: true, models: ['a'] })).error).toBeTruthy();
      expect((deps.modelSelection.apply as jest.Mock).mock.calls).toHaveLength(0);
    });

    it('reads and changes the models keys may use', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const read = await call(tools, 'manifest_agent_models_get', { agents: ['demo'] });
      expect(read.data).toMatchObject({ keys: [{ name: 'demo' }], models: [] });

      const model = { provider: 'openai', authType: 'api_key', model: 'gpt-4o' };
      const update = (args: object) =>
        call(tools, 'manifest_agent_models_update', { agents: ['demo'], ...args });
      expect((await update({ models: [model] })).data).toEqual({
        keys: [{ name: 'demo', allowed: null }],
        changes: [],
        undo: null,
      });
      await update({ all: true });
      await update({ add: [model] });
      const applied = (deps.keyLimits.apply as jest.Mock).mock.calls.map(([, , change]) => change);
      expect(applied).toEqual([{ models: [model] }, { models: null }, { add: [model] }]);
      await update({ remove: [model], without_replacement: true });
      expect((deps.keyLimits.apply as jest.Mock).mock.calls[3][4]).toEqual({
        replace_with: undefined,
        without_replacement: true,
      });
      expect((await update({})).error).toBeTruthy();
      expect((await update({ all: true, models: [model] })).error).toBeTruthy();
    });

    it('reads where keys use a model, replaces it and undoes it', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const uses = await call(tools, 'manifest_model_uses', { model: 'openai/gpt-4o' });
      expect(uses.data).toEqual({ uses: [], keys: [], choices: [] });
      expect(deps.modelUses.read).toHaveBeenCalledWith(expect.anything(), {
        model: 'openai/gpt-4o',
      });
      const preview = { model: 'openai/gpt-4o', with: null, except: ['demo'], dry_run: true };
      expect((await call(tools, 'manifest_model_replace', preview)).error).toBeFalsy();
      expect((deps.modelReplace.replace as jest.Mock).mock.calls[0].slice(1)).toEqual([
        { model: 'openai/gpt-4o', with: null, except: ['demo'] },
        { dryRun: true, userId: expect.anything() },
      ]);
      const undo = { rules: [], redirects: [] };
      expect((await call(tools, 'manifest_model_replace_undo', { undo })).data).toEqual({
        ok: true,
      });
      expect(deps.modelReplace.undo).toHaveBeenCalledWith(
        expect.anything(),
        undo,
        expect.anything(),
      );
    });

    it('adds and removes a custom provider', async () => {
      const tools = registerAll(makeDeps());
      const add = await call(tools, 'manifest_provider_custom_add', {
        name: 'cp',
        base_url: 'http://127.0.0.1:1/v1',
        alias: 'cp',
      });
      expect(add.error).toBeFalsy();
      expect((await call(tools, 'manifest_provider_custom_list')).error).toBeFalsy();
      expect(
        (await call(tools, 'manifest_provider_custom_remove', { name: 'cp' })).error,
      ).toBeFalsy();

      // An endpoint with no models and no explicit list is an error.
      const deps = makeDeps();
      (deps.customProviders.probeModels as jest.Mock).mockResolvedValueOnce([]);
      expect(
        (
          await call(registerAll(deps), 'manifest_provider_custom_add', {
            name: 'empty',
            base_url: 'http://127.0.0.1:1/v1',
          })
        ).error,
      ).toBe(true);
    });

    it('enables and disables a provider for an agent (route impact blocks disable)', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      expect(
        (await call(tools, 'manifest_agent_provider_enable', { agent: 'demo', provider: 'openai' }))
          .error,
      ).toBeFalsy();
      // The default tier points at openai, so disable must be rejected.
      const blocked = await call(tools, 'manifest_agent_provider_disable', {
        agent: 'demo',
        provider: 'openai',
      });
      expect(blocked.error).toBe(true);

      (deps.tiers.getTiers as jest.Mock).mockResolvedValueOnce([
        { tier: 'default', override_route: null, fallback_routes: [] },
      ]);
      expect(
        (
          await call(tools, 'manifest_agent_provider_disable', {
            agent: 'demo',
            provider: 'openai',
          })
        ).error,
      ).toBeFalsy();

      // No matching connection.
      expect(
        (
          await call(tools, 'manifest_agent_provider_enable', {
            agent: 'demo',
            provider: 'anthropic',
          })
        ).error,
      ).toBe(true);
    });

    it('covers the specificity branch of the route-impact scan', async () => {
      const deps = makeDeps();
      (deps.tiers.getTiers as jest.Mock).mockResolvedValue([
        { tier: 'default', override_route: null, fallback_routes: [] },
      ]);
      (deps.specificity.getAssignments as jest.Mock).mockResolvedValue([
        {
          category: 'coding',
          override_route: { provider: 'openai', authType: 'api_key', model: 'gpt-4o' },
          fallback_routes: [],
        },
      ]);
      const blocked = await call(registerAll(deps), 'manifest_agent_provider_disable', {
        agent: 'demo',
        provider: 'openai',
      });
      expect(blocked.error).toBe(true);
    });

    it('scans tier, header-tier, and specificity fallbacks for the disabled provider', async () => {
      const deps = makeDeps();
      const work = { ...CONNECTION, priority: 1, label: 'work' };
      (deps.providers.getProviders as jest.Mock).mockResolvedValue([work]);
      // Another openai key stays enabled on the agent, so unlabeled routes can move to it.
      (deps.tenantProviderRepo.find as jest.Mock).mockResolvedValue([
        { ...work, api_key_encrypted: 'enc' },
        { ...CONNECTION, id: 'conn-2', api_key_encrypted: 'enc' },
      ]);
      const matching = {
        provider: 'openai',
        authType: 'api_key',
        model: 'gpt-4o',
        keyLabel: 'work',
      };
      (deps.tiers.getTiers as jest.Mock).mockResolvedValue([
        // No keyLabel and another enabled key can serve it → not affected.
        {
          tier: 'default',
          override_route: { provider: 'openai', authType: 'api_key', model: 'gpt-4o' },
          fallback_routes: [],
        },
        { tier: 'team', override_route: null, fallback_routes: [matching] },
      ]);
      (deps.headerTiers.list as jest.Mock).mockResolvedValue([
        { id: 'h1', name: 'hdr', override_route: null, fallback_routes: [matching] },
      ]);
      (deps.specificity.getAssignments as jest.Mock).mockResolvedValue([
        // No provider field → matched by model id.
        { category: 'coding', override_route: null, fallback_routes: [{ model: 'gpt-4o' }] },
      ]);
      const blocked = await call(registerAll(deps), 'manifest_agent_provider_disable', {
        agent: 'demo',
        provider: 'openai',
      });
      expect(blocked.error).toBe(true);
    });
    it('lets the priority-0 key go when another key of the provider stays enabled (#3219)', async () => {
      const deps = makeDeps();
      const mine = { ...CONNECTION, id: 'conn-mine', label: 'mine', priority: 1 };
      (deps.tenantProviderRepo.find as jest.Mock).mockResolvedValue([
        { ...CONNECTION, api_key_encrypted: 'enc' },
        { ...mine, api_key_encrypted: 'enc' },
      ]);
      // The default tier's route is unlabeled: runtime moves it to `mine`.
      const allowed = await call(registerAll(deps), 'manifest_agent_provider_disable', {
        agent: 'demo',
        provider: 'openai',
        connection: 'default',
      });
      expect(allowed.error).toBe(false);
      expect(deps.agentEnabledProviderRepo.delete).toHaveBeenCalledWith({
        agent_id: 'agent-1',
        tenant_provider_id: 'conn-1',
      });
      expect(deps.agentEnabledProviderRepo.find).toHaveBeenCalledWith({
        where: { agent_id: 'agent-1' },
      });
    });
  });

  describe('routing tools', () => {
    it('reports status in each branch', async () => {
      const deps = makeDeps();
      expect(
        (await call(registerAll(deps), 'manifest_routing_status', { agent: 'demo' })).data,
      ).toMatchObject({ enabled: true });

      const noProviders = makeDeps();
      (noProviders.providers.getProviders as jest.Mock).mockResolvedValue([]);
      expect(
        (await call(registerAll(noProviders), 'manifest_routing_status', { agent: 'demo' })).data,
      ).toMatchObject({ reason: 'no_provider' });

      const noPricing = makeDeps();
      (noPricing.pricingSync.getAll as jest.Mock).mockReturnValue(new Map());
      expect(
        (await call(registerAll(noPricing), 'manifest_routing_status', { agent: 'demo' })).data,
      ).toMatchObject({ reason: 'pricing_cache_empty' });

      const notRoutable = makeDeps();
      (notRoutable.tiers.hasRoutableTier as jest.Mock).mockResolvedValue(false);
      expect(
        (await call(registerAll(notRoutable), 'manifest_routing_status', { agent: 'demo' })).data,
      ).toMatchObject({ reason: 'no_routable_models' });
    });

    it('reads and writes fallbacks', async () => {
      const tools = registerAll(makeDeps());
      expect(
        (await call(tools, 'manifest_routing_fallbacks_get', { agent: 'demo' })).error,
      ).toBeFalsy();
      expect(
        (await call(tools, 'manifest_routing_fallbacks_set', { agent: 'demo', models: ['a', 'b'] }))
          .error,
      ).toBeFalsy();
      expect(
        (await call(tools, 'manifest_routing_fallbacks_clear', { agent: 'demo' })).error,
      ).toBeFalsy();
    });

    it('reads and writes model params by tier and model', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      const got = await call(tools, 'manifest_routing_params_get', {
        agent: 'demo',
        tier: 'deep',
        model: 'gpt-5',
      });
      expect(got.data).toEqual({ tier: 'default', params: [] });
      expect(deps.routeModelParams.get).toHaveBeenCalledWith('agent-1', 'deep', 'gpt-5');

      const set = await call(tools, 'manifest_routing_params_set', {
        agent: 'demo',
        tier: 'deep',
        model: 'gpt-5',
        set: { 'reasoning.effort': 'high' },
        unset: ['temperature'],
      });
      expect(set.error).toBe(false);
      expect(deps.routeModelParams.update).toHaveBeenCalledWith('agent-1', 'deep', 'gpt-5', {
        set: { 'reasoning.effort': 'high' },
        unset: ['temperature'],
      });
    });

    it('hides the params write tool from a read-only token', () => {
      const tools = registerAll(makeDeps(), { ...OPERATOR, scopes: new Set(['mcp:read']) });
      expect(tools.has('manifest_routing_params_get')).toBe(true);
      expect(tools.has('manifest_routing_params_set')).toBe(false);
    });

    it('reads and writes Autofix and recording', async () => {
      const tools = registerAll(makeDeps());
      expect(
        (await call(tools, 'manifest_routing_autofix_get', { agent: 'demo' })).error,
      ).toBeFalsy();
      expect(
        (await call(tools, 'manifest_routing_autofix_set', { agent: 'demo', enabled: false }))
          .error,
      ).toBeFalsy();
      expect(
        (await call(tools, 'manifest_routing_recording_get', { agent: 'demo' })).error,
      ).toBeFalsy();
      expect(
        (await call(tools, 'manifest_routing_recording_set', { agent: 'demo', enabled: true }))
          .error,
      ).toBeFalsy();
    });

    it('manages custom tiers, including rollback', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      expect(
        (await call(tools, 'manifest_routing_custom_list', { agent: 'demo' })).error,
      ).toBeFalsy();
      expect(
        (
          await call(tools, 'manifest_routing_custom_create', {
            agent: 'demo',
            name: 'tier',
            header_key: 'x',
            header_value: 'y',
            badge_color: 'indigo',
            model: 'gpt-4o',
            provider: 'openai',
            fallbacks: ['gpt-4o'],
          })
        ).error,
      ).toBeFalsy();
      expect(
        (await call(tools, 'manifest_routing_custom_delete', { agent: 'demo', id: 'h1' })).error,
      ).toBeFalsy();

      (deps.headerTiers.setOverride as jest.Mock).mockRejectedValueOnce(new Error('nope'));
      expect(
        (
          await call(tools, 'manifest_routing_custom_create', {
            agent: 'demo',
            name: 'tier2',
            header_key: 'x',
            header_value: 'y',
            badge_color: 'indigo',
            model: 'gpt-4o',
            provider: 'openai',
          })
        ).error,
      ).toBe(true);

      // Fallbacks without a primary route are rejected.
      expect(
        (
          await call(tools, 'manifest_routing_custom_create', {
            agent: 'demo',
            name: 'tier3',
            header_key: 'x',
            header_value: 'y',
            badge_color: 'indigo',
            fallbacks: ['gpt-4o'],
          })
        ).error,
      ).toBe(true);
    });

    it('configures the default route, a custom tier, and toggles', async () => {
      const deps = makeDeps();
      const tools = registerAll(deps);
      expect(
        (
          await call(tools, 'manifest_agent_configure', {
            agent: 'demo',
            models: ['gpt-4o'],
            provider: 'openai',
          })
        ).error,
      ).toBeFalsy();
      expect(
        (
          await call(tools, 'manifest_agent_configure', {
            agent: 'demo',
            models: ['gpt-4o', 'gpt-4o'],
            provider: 'openai',
            tier: 'test',
            auth_type: 'api_key',
            key_label: 'default',
          })
        ).error,
      ).toBeFalsy();
      // Default tier with a fallback (set branch) and a custom tier with none.
      expect(
        (
          await call(tools, 'manifest_agent_configure', {
            agent: 'demo',
            models: ['gpt-4o', 'gpt-4o'],
            provider: 'openai',
          })
        ).error,
      ).toBeFalsy();
      expect(
        (
          await call(tools, 'manifest_agent_configure', {
            agent: 'demo',
            models: ['gpt-4o'],
            provider: 'openai',
            tier: 'test',
          })
        ).error,
      ).toBeFalsy();
      expect(
        (
          await call(tools, 'manifest_agent_configure', {
            agent: 'demo',
            autofix: false,
            recording: true,
          })
        ).error,
      ).toBeFalsy();

      // Nothing to configure.
      expect((await call(tools, 'manifest_agent_configure', { agent: 'demo' })).error).toBe(true);
      // tier without a route.
      expect(
        (await call(tools, 'manifest_agent_configure', { agent: 'demo', tier: 'x' })).error,
      ).toBe(true);
      // Unknown model without force.
      expect(
        (
          await call(tools, 'manifest_agent_configure', {
            agent: 'demo',
            models: ['nope'],
            provider: 'openai',
          })
        ).error,
      ).toBe(true);
      // force skips the check.
      expect(
        (
          await call(tools, 'manifest_agent_configure', {
            agent: 'demo',
            models: ['nope'],
            provider: 'openai',
            force: true,
          })
        ).error,
      ).toBeFalsy();
      // Missing provider.
      expect(
        (await call(tools, 'manifest_agent_configure', { agent: 'demo', models: ['gpt-4o'] }))
          .error,
      ).toBe(true);
    });

    it('checks the primary against its provider and takes its auth type from discovery', async () => {
      const deps = makeDeps();
      (deps.modelDiscovery.getModelsForAgent as jest.Mock).mockResolvedValue([
        { id: 'gpt-4o', provider: 'openai', displayName: 'GPT-4o', authType: 'api_key' },
        { id: 'gpt-5.4', provider: 'openai', displayName: 'GPT-5.4', authType: 'subscription' },
      ]);
      const tools = registerAll(deps);

      // A model another provider offers no longer passes the guard.
      const wrong = await call(tools, 'manifest_agent_configure', {
        agent: 'demo',
        models: ['gpt-4o'],
        provider: 'anthropic',
      });
      expect(wrong.error).toBe(true);
      expect(wrong.text).toContain('not offered by provider "anthropic"');

      // An unknown fallback is still named.
      const fallback = await call(tools, 'manifest_agent_configure', {
        agent: 'demo',
        models: ['gpt-4o', 'nope'],
        provider: 'openai',
      });
      expect(fallback.error).toBe(true);
      expect(fallback.text).toContain('Not in the models discovered for "demo": nope');

      // No auth_type: a subscription model stays a subscription route.
      await call(tools, 'manifest_agent_configure', {
        agent: 'demo',
        models: ['openai/gpt-5.4-subscription'],
        provider: 'openai',
      });
      expect(deps.tiers.setOverride).toHaveBeenLastCalledWith(
        'agent-1',
        expect.anything(),
        'default',
        'openai/gpt-5.4-subscription',
        'openai',
        'subscription',
        undefined,
      );
    });

    describe('fallbacks of manifest_agent_configure', () => {
      const model = (id: string, provider: string, authType = 'api_key') => ({
        id,
        provider,
        displayName: id,
        authType,
      });
      const route = (id: string, provider: string, authType = 'api_key', keyLabel?: string) => ({
        provider,
        authType,
        model: id,
        ...(keyLabel ? { keyLabel } : {}),
      });
      const withModels = (models: unknown[], defaultTier: Record<string, unknown> = {}) => {
        const deps = makeDeps();
        (deps.modelDiscovery.getModelsForAgent as jest.Mock).mockResolvedValue(models);
        (deps.tiers.getTiers as jest.Mock).mockResolvedValue([
          { tier: 'default', override_route: null, fallback_routes: null, ...defaultTier },
        ]);
        return deps;
      };

      it('run on the named connection, on the default route and on a custom tier', async () => {
        const deps = withModels([
          model('gpt-4o', 'openai'),
          model('gpt-4o-mini', 'openai'),
          model('gpt-5.4', 'openai', 'subscription'),
          model('claude-sonnet-4', 'anthropic'),
        ]);
        const tools = registerAll(deps);
        const args = {
          agent: 'demo',
          models: ['gpt-4o', 'gpt-4o-mini', 'gpt-5.4', 'claude-sonnet-4'],
          provider: 'openai',
          connection: 'Work',
        };
        const names = ['gpt-4o-mini', 'gpt-5.4', 'claude-sonnet-4'];
        const routes = [
          route('gpt-4o-mini', 'openai', 'api_key', 'Work'),
          route('gpt-5.4', 'openai', 'subscription', 'Work'),
          route('claude-sonnet-4', 'anthropic'),
        ];

        await call(tools, 'manifest_agent_configure', args);
        expect(deps.tiers.setFallbacks).toHaveBeenCalledWith(
          'agent-1',
          TENANT,
          'default',
          names,
          routes,
        );
        await call(tools, 'manifest_agent_configure', { ...args, tier: 'tier' });
        expect(deps.headerTiers.setFallbacks).toHaveBeenCalledWith(
          'agent-1',
          TENANT,
          'h1',
          names,
          routes,
        );
      });

      it('take the auth type of the route when a model is offered with two', async () => {
        const deps = withModels([
          model('gpt-5.4', 'openai', 'subscription'),
          model('gpt-4o', 'openai'),
          model('gpt-4o', 'openai', 'subscription'),
        ]);
        await call(registerAll(deps), 'manifest_agent_configure', {
          agent: 'demo',
          models: ['gpt-5.4', 'gpt-4o'],
          provider: 'openai',
        });
        expect((deps.tiers.setFallbacks as jest.Mock).mock.calls[0][4]).toEqual([
          route('gpt-4o', 'openai', 'subscription'),
        ]);
      });

      it('keep the connection they already have when none is named', async () => {
        const stored = [
          route('gpt-4o-mini', 'openai', 'api_key', 'Work'),
          route('gone', 'mistral', 'api_key', 'Old'),
          route('claude-sonnet-4', 'anthropic', 'subscription', 'Team'),
        ];
        const deps = withModels(
          [
            model('gpt-4o', 'openai'),
            model('gpt-4o-mini', 'openai'),
            model('claude-sonnet-4', 'anthropic', 'subscription'),
          ],
          { fallback_routes: stored },
        );
        await call(registerAll(deps), 'manifest_agent_configure', {
          agent: 'demo',
          models: ['gpt-4o', 'gpt-4o-mini', 'gone', 'anthropic/claude-sonnet-4-subscription'],
          provider: 'openai',
          force: true,
        });
        expect((deps.tiers.setFallbacks as jest.Mock).mock.calls[0][4]).toEqual(stored);
      });

      it.each([
        ['is offered with two auth types', ['claude-x', 'gpt-4o'], {}, {}],
        ['is unknown and force is on', ['claude-x', 'nope'], { force: true }, {}],
        [
          'leaves a streaming tier without a model that streams',
          ['gpt-image-1', 'gpt-image-1'],
          { provider: 'openai' },
          { response_mode: 'stream' },
        ],
      ])('change nothing when one %s', async (_case, models, args, defaultTier) => {
        const deps = withModels(
          [
            model('claude-x', 'anthropic'),
            model('gpt-4o', 'openai'),
            model('gpt-4o', 'openai', 'subscription'),
            model('gpt-image-1', 'openai'),
          ],
          defaultTier,
        );
        const res = await call(registerAll(deps), 'manifest_agent_configure', {
          agent: 'demo',
          models,
          provider: 'anthropic',
          ...args,
        });
        expect(res.error).toBe(true);
        expect(deps.tiers.setOverride).not.toHaveBeenCalled();
      });
    });

    it('rejects tier-only config and rolls back a failed new custom tier', async () => {
      const tools = registerAll(makeDeps());
      // tier with another toggle set reaches the "tier needs models" guard.
      expect(
        (await call(tools, 'manifest_agent_configure', { agent: 'demo', tier: 'x', autofix: true }))
          .error,
      ).toBe(true);

      const deps = makeDeps();
      (deps.headerTiers.list as jest.Mock).mockResolvedValueOnce([]);
      (deps.headerTiers.setOverride as jest.Mock).mockRejectedValueOnce(new Error('boom'));
      const res = await call(registerAll(deps), 'manifest_agent_configure', {
        agent: 'demo',
        models: ['gpt-4o'],
        provider: 'openai',
        tier: 'new',
      });
      expect(res.error).toBe(true);
      expect(deps.headerTiers.delete).toHaveBeenCalledWith('agent-1', 'h1');
    });

    it('runs an end-to-end route test across surfaces', async () => {
      const originalFetch = global.fetch;
      global.fetch = jest.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            model: 'gpt-4o',
            choices: [{ message: { content: 'OK' } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      try {
        const tools = registerAll(makeDeps());
        const res = await call(tools, 'manifest_routing_test', {
          agent: 'demo',
          prompt: 'hi',
          as: 'openclaw',
        });
        expect(res.data).toMatchObject({ ok: true, reply: 'OK', surface: 'chat_completions' });

        // messages surface
        global.fetch = jest.fn().mockResolvedValue(
          new Response(JSON.stringify({ model: 'm', content: [{ type: 'text', text: 'HI' }] }), {
            status: 200,
          }),
        );
        expect(
          (await call(tools, 'manifest_routing_test', { agent: 'demo', as: 'claude-code' })).data,
        ).toMatchObject({ surface: 'messages', reply: 'HI' });

        // unknown platform
        expect(
          (await call(tools, 'manifest_routing_test', { agent: 'demo', as: 'constructor' })).error,
        ).toBe(true);

        // upstream failure
        global.fetch = jest
          .fn()
          .mockResolvedValue(
            new Response(JSON.stringify({ error: { message: 'nope' } }), { status: 500 }),
          );
        expect(
          (await call(tools, 'manifest_routing_test', { agent: 'demo', as: 'openclaw' })).error,
        ).toBe(true);

        // 2xx with no payload
        global.fetch = jest
          .fn()
          .mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));
        expect(
          (await call(tools, 'manifest_routing_test', { agent: 'demo', as: 'openclaw' })).error,
        ).toBe(true);

        // Manifest error reply
        global.fetch = jest.fn().mockResolvedValue(
          new Response(
            JSON.stringify({
              choices: [{ message: { content: '[🦚 Manifest M100] no provider' } }],
            }),
            { status: 200 },
          ),
        );
        expect(
          (await call(tools, 'manifest_routing_test', { agent: 'demo', as: 'openclaw' })).error,
        ).toBe(true);
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('parses the responses surface', async () => {
      const originalFetch = global.fetch;
      global.fetch = jest.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            model: 'm',
            output: [{ type: 'message', content: [{ type: 'output_text', text: 'RESP' }] }],
          }),
          { status: 200 },
        ),
      );
      try {
        const res = await call(registerAll(makeDeps()), 'manifest_routing_test', {
          agent: 'demo',
          as: 'codex',
        });
        expect(res.data).toMatchObject({ surface: 'responses', reply: 'RESP' });
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe('model tools', () => {
    it('lists models and prices (provider id or display name)', async () => {
      const tools = registerAll(makeDeps());
      expect((await call(tools, 'manifest_models_list', { agent: 'demo' })).error).toBeFalsy();
      expect(
        (await call(tools, 'manifest_model_prices', { provider: 'openai' })).data,
      ).toMatchObject({
        models: [{ model_name: 'gpt-4o' }],
      });
      expect((await call(tools, 'manifest_model_prices', {})).error).toBeFalsy();
      // A provider alias resolves to the provider entry in the label lookup.
      const aliasDeps = makeDeps();
      (aliasDeps.modelPrices.getAll as jest.Mock).mockReturnValue({
        models: [
          {
            model_name: 'bedrock-model',
            provider: 'bedrock',
            input_price_per_million: 1,
            output_price_per_million: 2,
            display_name: 'BM',
            validated: true,
          },
        ],
        lastSyncedAt: null,
      });
      expect(
        (await call(registerAll(aliasDeps), 'manifest_model_prices', { provider: 'aws-bedrock' }))
          .data,
      ).toMatchObject({ models: [{ provider: 'bedrock' }] });
    });
  });

  describe('store tools', () => {
    it('finds models with the filters of the dashboard', async () => {
      const tools = registerAll(makeDeps());
      const row = { id: 'openai/gpt-4o', active: true, input_price_from: 2.5 };
      expect((await call(tools, 'manifest_store_list', {})).data).toMatchObject({
        total: 1,
        models: [row],
      });
      expect(
        (await call(tools, 'manifest_store_list', { max_input_price: 3, limit: 1 })).data,
      ).toMatchObject({ models: [row] });
      expect(
        (await call(tools, 'manifest_store_list', { auth_types: ['subscription'] })).data,
      ).toEqual({ total: 0, models: [] });
    });

    it('reads one model, or says how to find it', async () => {
      const tools = registerAll(makeDeps());
      expect((await call(tools, 'manifest_store_get', { id: 'openai/gpt-4o' })).data).toMatchObject(
        {
          name: 'GPT-4o',
        },
      );
      expect((await call(tools, 'manifest_store_get', { id: 'x/y' })).error).toBeTruthy();
    });

    it('lists the keys of a model, or says how to find it', async () => {
      const tools = registerAll(makeDeps());
      expect((await call(tools, 'manifest_store_keys', { id: 'openai/gpt-4o' })).data).toEqual({
        keys: [{ name: 'demo', can_use: true }],
      });
      expect((await call(tools, 'manifest_store_keys', { id: 'x/y' })).error).toBeTruthy();
    });
  });

  describe('request tools', () => {
    it('returns a page', async () => {
      const res = await call(registerAll(makeDeps()), 'manifest_requests_get', {
        agent: 'demo',
        status: 'success',
        origin: 'provider',
        limit: 10,
      });
      expect(res.data).toMatchObject({ next_cursor: 'c' });
    });

    it('filters by tags with the REST rule (S4, plan 4.5)', async () => {
      const deps = makeDeps();
      const res = await call(registerAll(deps), 'manifest_requests_get', {
        tags: { project: 'website', team: 'growth' },
      });
      expect(res.error).toBe(false);
      expect(deps.messages.getMessages).toHaveBeenCalledWith(
        expect.objectContaining({ tagFilters: { project: 'website', team: 'growth' } }),
      );

      const bad = makeDeps();
      const refused = await call(registerAll(bad), 'manifest_requests_get', {
        tags: { Project: 'website' },
      });
      expect(refused.error).toBe(true);
      expect(refused.text).toContain('The tag name "Project" has uppercase letters');
      expect(bad.messages.getMessages).not.toHaveBeenCalled();
    });

    it('takes several values of one name, trims them, and passes the platform filter', async () => {
      const deps = makeDeps();
      const res = await call(registerAll(deps), 'manifest_requests_get', {
        tags: { project: [' website', 'docs '], team: ' growth ', '@platform': 'codex' },
      });
      expect(res.error).toBe(false);
      expect(deps.messages.getMessages).toHaveBeenCalledWith(
        expect.objectContaining({
          tagFilters: { project: ['website', 'docs'], team: 'growth', '@platform': 'codex' },
        }),
      );
      const repeated = await call(registerAll(makeDeps()), 'manifest_requests_get', {
        tags: { project: ['a', 'a '] },
      });
      expect(repeated.text).toBe('The filter on "project" lists the same value twice.');
    });

    it('accepts a string or a list of strings in the tags schema, and no reserved name', () => {
      const schema = TAG_FILTERS_SCHEMA;
      expect(schema.safeParse({ project: 'a', team: ['b', 'c'] }).success).toBe(true);
      expect(schema.safeParse({ project: 3 }).success).toBe(false);
      expect(schema.safeParse(JSON.parse('{"__proto__":["x"]}')).success).toBe(false);
    });
  });

  describe('identity tools', () => {
    it('reports whoami and a doctor verdict', async () => {
      const tools = registerAll(makeDeps());
      expect((await call(tools, 'manifest_whoami')).data).toMatchObject({ tenantId: TENANT });
      expect((await call(tools, 'manifest_doctor')).data).toMatchObject({ ok: true });

      const empty = makeDeps();
      (empty.providers.getProviders as jest.Mock).mockResolvedValue([]);
      (empty.timeseries.getAgentList as jest.Mock).mockResolvedValue([]);
      expect((await call(registerAll(empty), 'manifest_doctor')).data).toMatchObject({ ok: false });

      const hollow = makeDeps();
      (hollow.providers.getProviders as jest.Mock).mockResolvedValue([
        { ...CONNECTION, cached_models: [] },
      ]);
      expect((await call(registerAll(hollow), 'manifest_doctor')).data).toMatchObject({
        ok: false,
      });

      // Hollow connection with no label exercises the label-less branch.
      const hollowNoLabel = makeDeps();
      (hollowNoLabel.providers.getProviders as jest.Mock).mockResolvedValue([
        { ...CONNECTION, label: '', cached_models: [] },
      ]);
      expect((await call(registerAll(hollowNoLabel), 'manifest_doctor')).data).toMatchObject({
        ok: false,
      });
    });

    it('doctor counts the models entered on a custom provider', async () => {
      const deps = makeDeps();
      (deps.providers.getProviders as jest.Mock).mockResolvedValue([
        { ...CONNECTION, provider: 'custom:c1', cached_models: null },
        { ...CONNECTION, provider: 'custom:c2', label: 'empty', cached_models: null },
      ]);
      (deps.customProviders.list as jest.Mock).mockResolvedValue([
        { id: 'c1', name: 'cp', models: [{ model_name: 'a' }] },
        { id: 'c2', name: 'empty', models: [] },
      ]);
      const { data } = await call(registerAll(deps), 'manifest_doctor');
      const { checks } = data as { checks: { name: string; detail: unknown }[] };
      expect(checks.find((c) => c.name === 'providers')?.detail).toEqual({
        connections: 2,
        hollow_connections: ['custom:c2/api_key/empty'],
      });
    });
  });

  describe('environment tools', () => {
    it('renders setup masked, revealed, and generic', async () => {
      const tools = registerAll(makeDeps());
      const masked = await call(tools, 'manifest_agent_setup', { agent: 'demo' });
      expect((masked.data as { setup: string }).setup).toContain('MNFST_AGENT_KEY');

      const revealed = await call(tools, 'manifest_agent_setup', { agent: 'demo', reveal: true });
      expect((revealed.data as { setup: string }).setup).not.toContain('MNFST_AGENT_KEY');

      const deps = makeDeps();
      (deps.lifecycle.findAgentInfo as jest.Mock).mockResolvedValue({
        agent_name: 'demo',
        display_name: 'Demo',
        agent_category: 'coding',
        agent_platform: 'unknown-platform',
      });
      const generic = await call(registerAll(deps), 'manifest_agent_setup', { agent: 'demo' });
      expect((generic.data as { setup: string }).setup).toContain('base URL');
    });

    it('rejects reveal without write scope and missing agents', async () => {
      const deps = makeDeps();
      (deps.lifecycle.findAgentInfo as jest.Mock).mockResolvedValueOnce(null);
      expect((await call(registerAll(deps), 'manifest_agent_setup', { agent: 'x' })).error).toBe(
        true,
      );

      const ro = registerAll(makeDeps(), { ...OPERATOR, scopes: new Set(['mcp:read']) });
      expect((await call(ro, 'manifest_agent_setup', { agent: 'demo', reveal: true })).error).toBe(
        true,
      );
      expect(ro.has('manifest_agent_env')).toBe(false);
      // Read-only generic setup omits the write-only env guidance.
      const roDeps = makeDeps();
      (roDeps.lifecycle.findAgentInfo as jest.Mock).mockResolvedValue({
        agent_name: 'demo',
        display_name: 'Demo',
        agent_category: 'coding',
        agent_platform: 'unknown-platform',
      });
      const roSetup = await call(
        registerAll(roDeps, { ...OPERATOR, scopes: new Set(['mcp:read']) }),
        'manifest_agent_setup',
        { agent: 'demo' },
      );
      expect((roSetup.data as { setup: string }).setup).not.toContain('manifest_agent_env');
    });

    it('returns env lines and the guide', async () => {
      const tools = registerAll(makeDeps());
      const env = await call(tools, 'manifest_agent_env', { agent: 'demo', export: true });
      expect((env.data as { lines: string[] }).lines[0]).toContain('export MANIFEST_AGENT_KEY=');
      expect((await call(tools, 'manifest_guide')).data).toHaveProperty('workflow');

      const deps = makeDeps();
      (deps.lifecycle.findAgentInfo as jest.Mock).mockResolvedValueOnce(null);
      expect((await call(registerAll(deps), 'manifest_agent_env', { agent: 'x' })).error).toBe(
        true,
      );
      const deps2 = makeDeps();
      (deps2.apiKeys.getKeyForAgent as jest.Mock).mockResolvedValueOnce({ keyPrefix: 'p' });
      expect((await call(registerAll(deps2), 'manifest_agent_env', { agent: 'demo' })).error).toBe(
        true,
      );
    });
  });
});
