/**
 * Manifest's model catalog against a real database:
 * - with no catalog, model lists are exactly the stored ones;
 * - a signed catalog adds the models a plan offers without a refresh, and
 *   never rewrites the stored list;
 * - it names models stored without a name, and describes their parameters;
 * - the provider grids offer exactly what the catalog lists;
 * - a provider without gateway code connects like any other, under its own id,
 *   and its stored model list follows the catalog.
 * The catalog is loaded through the service with a stubbed, signed fetch, so
 * no network call leaves the test.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import request from 'supertest';
import { createTestApp, TEST_AGENT_ID, TEST_API_KEY, TEST_TENANT_ID } from './helpers';
import { ModelCatalogService } from '../src/model-catalog/model-catalog.service';
import { ProviderParamSpecService } from '../src/routing/routing-core/provider-param-spec.service';
import { catalogTestSigner } from '../src/model-catalog/model-catalog.testing';

const CATALOG_URL = 'http://catalog.test/v1/catalog';
const AGENT_NAME = 'test-agent';
const signer = catalogTestSigner();

const CATALOG = {
  schema_version: 1,
  version: 12,
  generated_at: '2026-12-15T00:00:00.000Z',
  providers: [
    {
      id: 'openai',
      name: 'OpenAI',
      aliases: [],
      sort_order: 1,
      connections: [{ auth_type: 'subscription', builtin: true }],
    },
    {
      id: 'acme',
      name: 'Acme AI',
      aliases: [],
      sort_order: 2,
      connections: [
        {
          auth_type: 'api_key',
          builtin: false,
          api_surfaces: ['openai-chat'],
          base_url: 'https://api.acme.ai/v1',
        },
      ],
    },
  ],
  models: [
    {
      provider: 'openai',
      auth_type: 'subscription',
      id: 'gpt-6-sol',
      name: 'GPT-6 Sol',
      status: 'active',
    },
    {
      provider: 'openai',
      auth_type: 'subscription',
      id: 'gpt-6.3-nova',
      name: 'GPT-6.3 Nova',
      status: 'active',
      context_window: 1050000,
      params: [
        {
          path: 'verbosity_level',
          type: 'number',
          label: 'Verbosity level',
          description: 'How long answers are.',
          group: 'sampling',
        },
      ],
    },
    {
      provider: 'openai',
      auth_type: 'subscription',
      id: 'gpt-old',
      name: 'Old',
      status: 'retired',
    },
    {
      provider: 'acme',
      auth_type: 'api_key',
      id: 'acme-large',
      name: 'Acme Large',
      status: 'active',
      pricing: { input: 0.000001, output: 0.000002 },
    },
  ],
};

let app: INestApplication;
let ds: DataSource;
let catalog: ModelCatalogService;
let connectionId: string;

const api = () => request(app.getHttpServer());
const auth = (r: request.Test) => r.set('x-api-key', TEST_API_KEY);

interface ListedModel {
  model_name: string;
  display_name: string;
  context_window: number;
}

async function availableModels(): Promise<ListedModel[]> {
  const res = await auth(api().get(`/api/v1/routing/${AGENT_NAME}/available-models`)).expect(200);
  return res.body as ListedModel[];
}

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  catalog = app.get(ModelCatalogService);
  connectionId = uuid();
  await ds.query(
    `INSERT INTO tenant_providers
       (id, tenant_id, provider, auth_type, label, is_active, cached_models, models_fetched_at)
     VALUES ($1, $2, 'openai', 'subscription', 'catalog-e2e', true, $3, now())`,
    [
      connectionId,
      TEST_TENANT_ID,
      JSON.stringify([
        {
          id: 'gpt-6-sol',
          displayName: 'gpt-6-sol',
          provider: 'openai',
          contextWindow: 1050000,
          inputPricePerToken: 0,
          outputPricePerToken: 0,
          capabilityReasoning: false,
          capabilityCode: false,
          qualityScore: 3,
        },
      ]),
    ],
  );
  await ds.query(
    `INSERT INTO agent_enabled_providers (agent_id, tenant_provider_id) VALUES ($1, $2)`,
    [TEST_AGENT_ID, connectionId],
  );
}, 30000);

afterAll(async () => {
  process.env['MODEL_CATALOG_DISABLED'] = 'true';
  await app?.close();
});

describe('Model catalog', () => {
  it('reports itself disabled, changes nothing, and offers the bundled providers', async () => {
    const status = await auth(api().get('/api/v1/model-catalog/status')).expect(200);
    expect(status.body).toMatchObject({ enabled: false, loaded: false, models: 0 });
    expect((await availableModels()).map((m) => m.model_name)).toEqual(['gpt-6-sol']);
    const offered = await auth(api().get('/api/v1/provider-catalog')).expect(200);
    expect(offered.body.source).toBe('bundled');
    expect(offered.body.providers.length).toBeGreaterThan(10);
  });

  it('adds the plan models the stored list lacks, without a refresh or a write', async () => {
    const originalFetch = global.fetch;
    process.env['MODEL_CATALOG_URL'] = CATALOG_URL;
    process.env['MODEL_CATALOG_PUBLIC_KEYS'] = signer.publicKeys;
    delete process.env['MODEL_CATALOG_DISABLED'];
    global.fetch = (async (input: Parameters<typeof fetch>[0]) => {
      if (input !== CATALOG_URL) throw new Error(`unexpected fetch of ${String(input)}`);
      return signer.response(CATALOG);
    }) as typeof fetch;
    try {
      expect(await catalog.refresh()).toBe(true);
    } finally {
      global.fetch = originalFetch;
      delete process.env['MODEL_CATALOG_URL'];
    }

    const status = await auth(api().get('/api/v1/model-catalog/status')).expect(200);
    expect(status.body).toMatchObject({ enabled: true, loaded: true, version: 12, models: 4 });

    const models = await availableModels();
    expect(models.map((m) => m.model_name).sort()).toEqual(['gpt-6-sol', 'gpt-6.3-nova']);
    expect(models.find((m) => m.model_name === 'gpt-6.3-nova')!.context_window).toBe(1050000);
    // The stored row only had an id for a name.
    expect(models.find((m) => m.model_name === 'gpt-6-sol')!.display_name).toBe('GPT-6 Sol');
    const specs = await app
      .get(ProviderParamSpecService)
      .getSpecs('openai', 'subscription', 'gpt-6.3-nova');
    expect(specs.map((s) => s.path)).toEqual(['verbosity_level']);

    const [row] = await ds.query(`SELECT cached_models FROM tenant_providers WHERE id = $1`, [
      connectionId,
    ]);
    expect(JSON.parse(row.cached_models as string)).toHaveLength(1);
  });

  it('offers exactly the providers the catalog lists, and how each connects', async () => {
    const res = await auth(api().get('/api/v1/provider-catalog')).expect(200);
    expect(res.body.source).toBe('catalog');
    expect(res.body.providers.map((p: { id: string }) => p.id)).toEqual(['openai', 'acme']);
    expect(res.body.providers[1].connections[0]).toMatchObject({
      connect: 'compatible',
      apiSurface: 'openai-chat',
      modelsFromCatalog: true,
    });
  });

  it('connects a provider only the catalog knows like any other, with several keys', async () => {
    const connect = (body: object) =>
      auth(api().post(`/api/v1/routing/${AGENT_NAME}/providers`)).send(body);
    const first = await connect({ provider: 'acme', apiKey: 'acme-secret-123456' }).expect(201);
    expect(first.body).toMatchObject({ provider: 'acme', auth_type: 'api_key', region: null });
    await connect({ provider: 'acme', apiKey: 'acme-secret-654321', label: 'Work' }).expect(201);
    await connect({ provider: 'nobody', apiKey: 'nobody-secret-1' }).expect(400);
    await connect({ provider: 'acme', apiKey: 'k', region: 'openai:https://evil.test' }).expect(
      400,
    );

    const rows = await ds.query(
      `SELECT label, region, cached_models FROM tenant_providers WHERE provider = 'acme' ORDER BY priority`,
    );
    expect(rows.map((r: { label: string; region: string }) => [r.label, r.region])).toEqual([
      ['Default', 'openai:https://api.acme.ai/v1'],
      ['Work', 'openai:https://api.acme.ai/v1'],
    ]);
    expect(JSON.parse(rows[0].cached_models as string)).toMatchObject([
      { id: 'acme-large', displayName: 'Acme Large', inputPricePerToken: 0.000001 },
    ]);
    expect((await availableModels()).filter((m) => m.model_name === 'acme-large')).toHaveLength(1);
  });

  it('keeps the stored list of such a connection equal to the catalog', async () => {
    const added = { ...CATALOG.models[3], id: 'acme-small', name: 'Acme Small' };
    const next = {
      ...CATALOG,
      generated_at: '2026-12-15T12:00:00.000Z',
      models: [...CATALOG.models, added],
    };
    const originalFetch = global.fetch;
    process.env['MODEL_CATALOG_URL'] = CATALOG_URL;
    global.fetch = (async () => signer.response(next)) as typeof fetch;
    try {
      expect(await catalog.refresh()).toBe(true);
    } finally {
      global.fetch = originalFetch;
      delete process.env['MODEL_CATALOG_URL'];
    }
    const stored = async () => {
      const rows = await ds.query(
        `SELECT cached_models FROM tenant_providers WHERE provider = 'acme'`,
      );
      return rows.map(
        (r: { cached_models: string }) => (JSON.parse(r.cached_models) as unknown[]).length,
      );
    };
    // The catalog tells its listeners without waiting for them.
    for (let i = 0; i < 50 && (await stored()).includes(1); i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(await stored()).toEqual([2, 2]);
  });

  it('checks for a new version on demand, on a self-hosted install only', async () => {
    const originalFetch = global.fetch;
    const mode = process.env['MANIFEST_MODE'];
    const next = { ...CATALOG, version: 13, generated_at: '2026-12-16T00:00:00.000Z' };
    process.env['MODEL_CATALOG_URL'] = CATALOG_URL;
    global.fetch = (async () => signer.response(next)) as typeof fetch;
    try {
      await api().post('/api/v1/model-catalog/refresh').expect(401);
      process.env['MANIFEST_MODE'] = 'cloud';
      await auth(api().post('/api/v1/model-catalog/refresh')).expect(404);
      process.env['MANIFEST_MODE'] = 'selfhosted';
      const res = await auth(api().post('/api/v1/model-catalog/refresh')).expect(200);
      expect(res.body).toMatchObject({ applied: true, enabled: true, version: 13 });
      const kept = await ds.query(`SELECT url FROM model_catalog_snapshots`);
      expect(kept).toEqual([{ url: CATALOG_URL }]);
    } finally {
      global.fetch = originalFetch;
      delete process.env['MODEL_CATALOG_URL'];
      if (mode === undefined) delete process.env['MANIFEST_MODE'];
      else process.env['MANIFEST_MODE'] = mode;
    }
  });
});
