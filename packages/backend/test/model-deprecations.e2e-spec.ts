/**
 * GET /api/v1/model-deprecations against a real database.
 *
 * Two tenants route to different deprecated models. Each must see its own
 * agents, routes and discovered models, and nothing of the other tenant's.
 * The catalogue is the unit-test fixture, loaded through the service with a
 * stubbed fetch, so no network call leaves the test.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import request from 'supertest';
import { createTestApp, TEST_AGENT_ID, TEST_API_KEY, TEST_TENANT_ID } from './helpers';
import { HeaderTier } from '../src/entities/header-tier.entity';
import { ModelDeprecationCatalogService } from '../src/model-deprecations/model-deprecation-catalog.service';
import type {
  RoutedModelDeprecation,
  TenantModelDeprecations,
} from '../src/model-deprecations/model-deprecation.types';

const CATALOG_URL = 'http://catalog.test/models/catalog.json';
const CATALOG_TEXT = readFileSync(
  join(__dirname, '../src/model-deprecations/__fixtures__/catalog.v1.json'),
  'utf8',
);
const USER_B = 'deprecations-user-b';
const USER_WITHOUT_TENANT = 'deprecations-user-none';

const GPT_4O = { provider: 'openai', authType: 'api_key', model: 'gpt-4o' };
const RETIRED_CLAUDE = {
  provider: 'anthropic',
  authType: 'api_key',
  model: 'claude-sonnet-4-5-20250929',
};
const HEALTHY = { provider: 'openai', authType: 'api_key', model: 'gpt-5.1' };

let app: INestApplication;
let ds: DataSource;
let catalog: ModelDeprecationCatalogService;
let bAgentId: string;

const api = () => request(app.getHttpServer());
const asA = (r: request.Test) => r.set('x-api-key', TEST_API_KEY);
const asB = (r: request.Test) => r.set('x-api-key', TEST_API_KEY).set('x-test-user-id', USER_B);

async function loadCatalog(): Promise<void> {
  const originalFetch = global.fetch;
  process.env['MODEL_DEPRECATIONS_URL'] = CATALOG_URL;
  delete process.env['MODEL_DEPRECATIONS_DISABLED'];
  global.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    if (input !== CATALOG_URL) throw new Error(`unexpected fetch of ${String(input)}`);
    return new Response(CATALOG_TEXT, { status: 200 });
  }) as typeof fetch;
  try {
    expect(await catalog.refreshCatalog()).toBe(true);
  } finally {
    global.fetch = originalFetch;
    delete process.env['MODEL_DEPRECATIONS_URL'];
    process.env['MODEL_DEPRECATIONS_DISABLED'] = 'true';
  }
}

async function setTier(
  agentId: string,
  tier: string,
  primary: object | null,
  fallbacks: object[] | null = null,
): Promise<void> {
  await ds.query(
    `INSERT INTO tier_assignments (id, agent_id, tier, override_route, auto_assigned_route, fallback_routes, updated_at)
     VALUES ($1,$2,$3,$4::jsonb,NULL,$5::jsonb, now())
     ON CONFLICT (agent_id, tier) DO UPDATE SET
       override_route = EXCLUDED.override_route,
       fallback_routes = EXCLUDED.fallback_routes`,
    [
      uuid(),
      agentId,
      tier,
      primary ? JSON.stringify(primary) : null,
      fallbacks ? JSON.stringify(fallbacks) : null,
    ],
  );
}

const places = (routed: RoutedModelDeprecation[]) =>
  routed.map((r) => [r.agent, r.where, r.where_name, r.role, r.provider, r.model]);

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  catalog = app.get(ModelDeprecationCatalogService);

  // Tenant B is created by onboarding its first agent, as in production.
  const created = await asB(api().post('/api/v1/agents')).send({ name: 'b-agent' }).expect(201);
  bAgentId = created.body.agent.id as string;
  const [bAgent] = await ds.query(`SELECT tenant_id FROM agents WHERE id = $1`, [bAgentId]);
  expect(bAgent.tenant_id).not.toBe(TEST_TENANT_ID);

  // Tenant A: the seeded agent has complexity routing on, so its scoring
  // tiers route and its default tier does not.
  await setTier(TEST_AGENT_ID, 'standard', GPT_4O, [HEALTHY, RETIRED_CLAUDE]);
  await setTier(TEST_AGENT_ID, 'default', RETIRED_CLAUDE);
  await ds.getRepository(HeaderTier).save({
    id: 'ht-deprecations-a',
    tenant_id: TEST_TENANT_ID,
    agent_id: TEST_AGENT_ID,
    name: 'Premium',
    header_key: 'x-manifest-tier',
    header_value: 'premium',
    badge_color: 'indigo',
    sort_order: 0,
    enabled: true,
    override_route: GPT_4O,
    fallback_routes: null,
  } as Partial<HeaderTier> as HeaderTier);
  // A model tenant A can pick but does not route to.
  await ds.query(
    `INSERT INTO tenant_providers (id, tenant_id, provider, auth_type, is_active, cached_models, connected_at, updated_at)
     VALUES ($1,$2,'gemini','api_key',true,$3, now(), now())`,
    [
      'tp-deprecations-a',
      TEST_TENANT_ID,
      JSON.stringify([
        {
          id: 'gemini-2.0-flash',
          displayName: 'Gemini 2.0 Flash',
          provider: 'gemini',
          contextWindow: 1000000,
          inputPricePerToken: null,
          outputPricePerToken: null,
          capabilityReasoning: false,
          capabilityCode: false,
          qualityScore: 3,
        },
      ]),
    ],
  );

  // Tenant B: complexity routing is off for a new agent, so only its default
  // tier routes.
  await ds.query(`UPDATE agents SET complexity_routing_enabled = false WHERE id = $1`, [bAgentId]);
  await setTier(bAgentId, 'default', RETIRED_CLAUDE);
  await setTier(bAgentId, 'standard', GPT_4O);
});

afterAll(async () => {
  await app.close();
});

describe('GET /api/v1/model-deprecations', () => {
  it('requires authentication', async () => {
    await api().get('/api/v1/model-deprecations').expect(401);
  });

  it('answers empty while no catalogue is loaded', async () => {
    const res = await asA(api().get('/api/v1/model-deprecations')).expect(200);

    expect(res.body).toEqual({ items: [], routed: [] });
  });

  describe('with a catalogue', () => {
    beforeAll(loadCatalog);

    it('gives tenant A its own live routes and pickable models', async () => {
      const res = await asA(api().get('/api/v1/model-deprecations')).expect(200);
      const body = res.body as TenantModelDeprecations;

      expect(places(body.routed)).toEqual([
        ['test-agent', 'tier', 'standard', 'primary', 'openai', 'gpt-4o'],
        ['test-agent', 'tier', 'standard', 'fallback', 'anthropic', 'claude-sonnet-4-5-20250929'],
        ['test-agent', 'header', 'Premium', 'primary', 'openai', 'gpt-4o'],
      ]);
      expect(body.routed[0]).toMatchObject({
        agent_display_name: 'Test Agent',
        provider_name: 'OpenAI',
        shutdown_on: '2026-12-09',
        url: 'https://manifest.build/models/openai/gpt-4o/',
      });
      expect(body.items.map((i) => `${i.provider}/${i.model}`).sort()).toEqual([
        'anthropic/claude-sonnet-4-5-20250929',
        'gemini/gemini-2.0-flash',
        'openai/gpt-4o',
      ]);
      const claude = body.items.find((i) => i.provider === 'anthropic');
      expect(claude?.level).toBe('retired');
      expect(body.items.find((i) => i.provider === 'gemini')?.level).toBe('redirected');
    });

    it('gives tenant B only its own agent, and none of tenant A', async () => {
      const res = await asB(api().get('/api/v1/model-deprecations')).expect(200);
      const body = res.body as TenantModelDeprecations;

      expect(places(body.routed)).toEqual([
        ['b-agent', 'tier', 'default', 'primary', 'anthropic', 'claude-sonnet-4-5-20250929'],
      ]);
      expect(JSON.stringify(body)).not.toContain('test-agent');
      expect(JSON.stringify(body)).not.toContain('Premium');
      // gemini-2.0-flash is only discovered on tenant A's connection.
      expect(body.items.map((i) => `${i.provider}/${i.model}`).sort()).toEqual([
        'anthropic/claude-sonnet-4-5-20250929',
        'openai/gpt-4o',
      ]);
    });

    it('answers empty for a user that has no tenant yet', async () => {
      const res = await api()
        .get('/api/v1/model-deprecations')
        .set('x-api-key', TEST_API_KEY)
        .set('x-test-user-id', USER_WITHOUT_TENANT)
        .expect(200);

      expect(res.body).toEqual({ items: [], routed: [] });
    });

    it('stops reporting the routes of a deleted agent', async () => {
      await ds.query(`UPDATE agents SET deleted_at = now() WHERE id = $1`, [bAgentId]);

      const res = await asB(api().get('/api/v1/model-deprecations')).expect(200);

      expect(res.body.routed).toEqual([]);
    });
  });
});
