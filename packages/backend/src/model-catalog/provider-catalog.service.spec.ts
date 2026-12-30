import { NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { ModelCatalogService } from './model-catalog.service';
import type { CatalogModelEntry, CatalogProviderEntry, ModelCatalog } from './model-catalog.types';
import {
  bundledProviders,
  catalogCustomModels,
  ProviderCatalogService,
  toCustomProviderModel,
} from './provider-catalog.service';
import { ConnectCatalogProviderDto } from './dto/connect-catalog-provider.dto';
import { ProviderCatalogController } from './provider-catalog.controller';
import { CatalogCustomProviderSyncService } from './catalog-custom-provider-sync.service';

function model(extra: Partial<CatalogModelEntry> = {}): CatalogModelEntry {
  return {
    provider: 'acme',
    authType: 'api_key',
    id: 'acme-1',
    name: 'Acme 1',
    wireId: null,
    status: 'active',
    contextWindow: 128000,
    maxOutputTokens: null,
    inputModalities: null,
    outputModalities: null,
    capabilities: [],
    inputPricePerToken: 0.000001,
    outputPricePerToken: 0.000004,
    firstSeenAt: null,
    params: null,
    ...extra,
  };
}

const ACME: CatalogProviderEntry = {
  id: 'acme',
  name: 'Acme AI',
  aliases: [],
  kind: 'inference',
  description: null,
  logo: null,
  color: null,
  sortOrder: 900,
  connections: [
    {
      authType: 'api_key',
      label: null,
      apiSurfaces: ['openai-chat'],
      baseUrl: 'https://api.acme.ai/v1',
      keyPrefix: null,
      keyUrl: null,
      builtin: false,
      closed: false,
      note: null,
    },
  ],
};

function catalogMock(providers: CatalogProviderEntry[] | null, models: CatalogModelEntry[] = []) {
  return {
    providers: jest.fn(() => providers),
    version: jest.fn(() => 7),
    modelsFor: jest.fn(() => models),
    onChange: jest.fn(),
  } as unknown as ModelCatalogService & { onChange: jest.Mock };
}

const noneSaved = jest.fn().mockResolvedValue([]);

describe('catalog custom models', () => {
  it('maps prices to per-million rows and drops retired models', () => {
    expect(toCustomProviderModel(model({ wireId: 'acme-wire' }))).toEqual({
      model_name: 'acme-wire',
      input_price_per_million_tokens: 1,
      output_price_per_million_tokens: 4,
      context_window: 128000,
    });
    expect(
      toCustomProviderModel(
        model({ inputPricePerToken: null, outputPricePerToken: null, contextWindow: null }),
      ),
    ).toEqual({ model_name: 'acme-1' });
    const entries = [
      model(),
      model({ id: 'old', status: 'retired' }),
      model({ id: 'painter', outputModalities: ['text', 'image'] }),
    ];
    expect(catalogCustomModels(entries).map((m) => m.model_name)).toEqual(['acme-1']);
  });

  it('gives per-million prices without floating point noise', () => {
    const prices = { inputPricePerToken: 0.0000006, outputPricePerToken: 0.00000007 };
    expect(toCustomProviderModel(model(prices))).toMatchObject({
      input_price_per_million_tokens: 0.6,
      output_price_per_million_tokens: 0.07,
    });
  });

  it('bundles the provider list shipped with the release', () => {
    expect(bundledProviders().length).toBeGreaterThan(10);
    expect(bundledProviders()).toBe(bundledProviders());
  });
});

describe('ProviderCatalogService', () => {
  it('offers the live catalog, else the bundled list', () => {
    const live = new ProviderCatalogService(catalogMock([ACME], [model()]), {} as never).list();
    expect(live).toMatchObject({ source: 'catalog', version: 7 });
    expect(live.providers[0]!.connections[0]).toMatchObject({
      connect: 'compatible',
      modelsFromCatalog: true,
    });
    const offline = new ProviderCatalogService(catalogMock(null), {} as never).list();
    expect(offline.source).toBe('bundled');
    expect(offline.providers.some((p) => p.id === 'openai')).toBe(true);
    expect(offline.providers.every((p) => p.connections.every((c) => !c.modelsFromCatalog))).toBe(
      true,
    );
  });

  it('connects a compatible provider as a linked custom provider', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'cp-1', name: 'Acme AI', alias: 'acme' });
    const svc = new ProviderCatalogService(catalogMock([ACME], [model()]), {
      create,
      list: noneSaved,
    } as never);
    await svc.connect('t1', 'u1', 'acme', 'sk-acme-123456');
    expect(create).toHaveBeenCalledWith(
      't1',
      {
        name: 'Acme AI',
        alias: 'acme',
        base_url: 'https://api.acme.ai/v1',
        api_kind: 'openai',
        models: [expect.objectContaining({ model_name: 'acme-1' })],
        apiKey: 'sk-acme-123456',
      },
      'u1',
      { catalogProviderId: 'acme' },
    );
  });

  it('keeps a provider the workspace added by hand, and connects next to it', async () => {
    const create = jest.fn().mockResolvedValue({});
    const list = jest.fn().mockResolvedValue([
      { name: 'acme ai', alias: 'Acme', catalog_provider_id: null },
      { name: 'Acme AI 2', alias: null, catalog_provider_id: null },
    ]);
    const svc = new ProviderCatalogService(catalogMock([ACME], [model()]), {
      create,
      list,
    } as never);
    await svc.connect('t1', 'u1', 'acme', 'sk-acme-123456');
    expect(create.mock.calls[0][1]).toMatchObject({ name: 'Acme AI 3' });
    expect(create.mock.calls[0][1]).not.toHaveProperty('alias');
  });

  it('refuses to connect the same catalog provider twice', async () => {
    const create = jest.fn();
    const list = jest.fn().mockResolvedValue([{ name: 'Mine', catalog_provider_id: 'acme' }]);
    const svc = new ProviderCatalogService(catalogMock([ACME], [model()]), {
      create,
      list,
    } as never);
    await expect(svc.connect('t1', 'u1', 'acme', 'sk-acme-123456')).rejects.toThrow(
      'Acme AI is already connected',
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('uses the Anthropic API kind for an Anthropic-compatible provider', async () => {
    const create = jest.fn().mockResolvedValue({});
    const anthropicLike = {
      ...ACME,
      connections: [{ ...ACME.connections[0]!, apiSurfaces: ['anthropic-messages'] }],
    };
    const svc = new ProviderCatalogService(catalogMock([anthropicLike], [model()]), {
      create,
      list: noneSaved,
    } as never);
    await svc.connect('t1', null, 'acme', 'sk-ant-123456');
    expect(create.mock.calls[0][1]).toMatchObject({ api_kind: 'anthropic' });
  });

  it('refuses unknown providers and built-in providers', async () => {
    const svc = new ProviderCatalogService(catalogMock([ACME]), {
      create: jest.fn(),
      list: noneSaved,
    } as never);
    await expect(svc.connect('t1', null, 'nobody', 'sk-12345678')).rejects.toThrow(
      NotFoundException,
    );
    const offline = new ProviderCatalogService(catalogMock(null), {
      create: jest.fn(),
      list: noneSaved,
    } as never);
    await expect(offline.connect('t1', null, 'openai', 'sk-12345678')).rejects.toThrow(
      'connects through its own setup',
    );
  });
});

describe('ProviderCatalogController', () => {
  it('lists and connects, requiring a workspace to connect', async () => {
    const providers = {
      list: jest.fn(() => ({ source: 'bundled', version: 1, providers: [] })),
      connect: jest.fn().mockResolvedValue({ id: 'cp-1', name: 'Acme AI', alias: 'acme' }),
    };
    const c = new ProviderCatalogController(providers as never);
    expect(c.list()).toEqual({ source: 'bundled', version: 1, providers: [] });
    expect(await c.connect({ tenantId: 't1', userId: 'u1' }, 'acme', { apiKey: 'k' })).toEqual({
      id: 'cp-1',
      name: 'Acme AI',
      alias: 'acme',
      provider: 'custom:cp-1',
    });
    expect(providers.connect).toHaveBeenCalledWith('t1', 'u1', 'acme', 'k');
    await expect(
      c.connect({ tenantId: null, userId: 'u1' }, 'acme', { apiKey: 'k' }),
    ).rejects.toThrow('Create a key before connecting providers');
  });
});

describe('ConnectCatalogProviderDto', () => {
  const check = async (body: object) => {
    const dto = plainToInstance(ConnectCatalogProviderDto, body);
    return { key: dto.apiKey, ok: (await validate(dto)).length === 0 };
  };

  it('trims the key and refuses one that is missing, short or not text', async () => {
    expect(await check({ apiKey: '  sk-acme-123456  ' })).toEqual({
      key: 'sk-acme-123456',
      ok: true,
    });
    for (const apiKey of [undefined, '  short  ', 42, 'x'.repeat(4097)]) {
      expect((await check({ apiKey })).ok).toBe(false);
    }
  });
});

describe('CatalogCustomProviderSyncService', () => {
  const catalogDoc = { providers: new Map([['acme', ACME]]) } as unknown as ModelCatalog;

  it('rewrites linked providers whose catalog list changed, and nothing else', async () => {
    const update = jest.fn().mockResolvedValue({});
    update.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('gone'));
    const linked = [
      { id: 'cp-1', tenant_id: 't1', name: 'Acme AI', catalog_provider_id: 'acme', models: [] },
      { id: 'cp-2', tenant_id: 't2', name: 'Acme AI', catalog_provider_id: 'acme', models: [] },
      {
        id: 'cp-3',
        tenant_id: 't3',
        name: 'Acme AI',
        catalog_provider_id: 'acme',
        models: catalogCustomModels([model()]).map((m) => ({ ...m, price_estimated: true })),
      },
      {
        id: 'cp-5',
        tenant_id: 't5',
        name: 'Acme AI',
        catalog_provider_id: 'acme',
        models: [{ ...catalogCustomModels([model()])[0]!, context_window: 1 }],
      },
      { id: 'cp-4', tenant_id: 't4', name: 'Old', catalog_provider_id: 'removed', models: [] },
    ];
    const catalog = catalogMock([ACME], [model()]);
    const sync = new CatalogCustomProviderSyncService(
      catalog,
      { update } as never,
      {
        find: jest.fn().mockResolvedValue(linked),
      } as never,
    );
    const logger = (sync as unknown as { logger: Record<string, () => void> }).logger;
    jest.spyOn(logger, 'warn').mockImplementation();
    jest.spyOn(logger, 'log').mockImplementation();
    sync.onModuleInit();
    expect(catalog.onChange).toHaveBeenCalled();
    expect(await sync.sync(catalogDoc)).toBe(2);
    expect(update.mock.calls.map(([id]) => id)).toEqual(['cp-1', 'cp-2', 'cp-5']);
    expect(update.mock.calls[0]).toEqual([
      'cp-1',
      't1',
      { models: catalogCustomModels([model()]) },
    ]);
  });

  it('leaves a linked provider alone when the catalog has no models for it', async () => {
    const update = jest.fn();
    const sync = new CatalogCustomProviderSyncService(
      catalogMock([ACME], []),
      { update } as never,
      {
        find: jest.fn().mockResolvedValue([
          {
            id: 'cp-1',
            tenant_id: 't1',
            name: 'Acme AI',
            catalog_provider_id: 'acme',
            models: [],
          },
        ]),
      } as never,
    );
    expect(await sync.sync(catalogDoc)).toBe(0);
    expect(update).not.toHaveBeenCalled();
  });
});
