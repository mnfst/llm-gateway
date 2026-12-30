import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderCatalogResponse } from '../../src/services/api/provider-catalog';

vi.unmock('../../src/services/api/provider-catalog');

const COMPATIBLE: ProviderCatalogResponse = {
  source: 'catalog',
  version: 12,
  providers: [
    {
      id: 'openai',
      name: 'OpenAI (catalog name)',
      description: 'GPT from the catalog',
      logo: null,
      color: null,
      sortOrder: 1,
      connections: [
        {
          authType: 'api_key',
          label: null,
          note: null,
          closed: false,
          keyPrefix: 'sk-',
          keyUrl: 'https://platform.openai.com/api-keys',
          connect: 'builtin',
          apiSurface: null,
          modelsFromCatalog: true,
        },
        {
          authType: 'subscription',
          label: null,
          note: null,
          closed: true,
          keyPrefix: null,
          keyUrl: null,
          connect: 'builtin',
          apiSurface: null,
          modelsFromCatalog: true,
        },
      ],
    },
    {
      id: 'acme',
      name: 'Acme AI',
      description: null,
      logo: 'data:image/png;base64,iVBORw0KGgo=',
      color: '#123456',
      sortOrder: 2,
      connections: [
        {
          authType: 'api_key',
          label: null,
          note: null,
          closed: false,
          keyPrefix: 'ak-',
          keyUrl: null,
          connect: 'compatible',
          apiSurface: 'anthropic-messages',
          modelsFromCatalog: false,
        },
      ],
    },
    {
      id: 'retired-in-code',
      name: 'Gone',
      description: null,
      logo: null,
      color: null,
      sortOrder: 3,
      connections: [
        {
          authType: 'api_key',
          label: null,
          note: null,
          closed: false,
          keyPrefix: null,
          keyUrl: null,
          connect: 'builtin',
          apiSurface: null,
          modelsFromCatalog: false,
        },
      ],
    },
  ],
};

function respond(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );
}

describe('provider catalog', () => {
  const fetchMock = vi.fn();

  beforeEach(async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    const store = await import('../../src/services/provider-catalog-store');
    store.resetProviderCatalog();
  });

  afterEach(() => vi.unstubAllGlobals());

  it('loads once and offers only what the catalog lists, in its order', async () => {
    fetchMock.mockImplementation(() => respond(COMPATIBLE));
    const store = await import('../../src/services/provider-catalog-store');
    await Promise.all([store.loadProviderCatalog(), store.loadProviderCatalog()]);
    await store.loadProviderCatalog();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toContain('/api/v1/provider-catalog');

    const byok = store.offeredProviderDefs('byok', () => false);
    expect(byok.map((p) => p.id)).toEqual(['openai', 'acme']);
    expect(byok[0]).toMatchObject({
      name: 'OpenAI (catalog name)',
      subtitle: 'GPT from the catalog',
      catalogKeyUrl: 'https://platform.openai.com/api-keys',
    });
    expect(store.modelsFromCatalog('openai', 'api_key')).toBe(true);
    expect(store.modelsFromCatalog('acme', 'api_key')).toBe(false);
    expect(store.providerCatalog()?.version).toBe(12);
  });

  it('keeps a closed connection only where the workspace has it, and builds compatible tiles', async () => {
    fetchMock.mockImplementation(() => respond(COMPATIBLE));
    const store = await import('../../src/services/provider-catalog-store');
    await store.loadProviderCatalog();
    expect(store.offeredProviderDefs('subscriptions', () => false)).toEqual([]);
    expect(store.offeredProviderDefs('byok', () => false)[1]).toMatchObject({
      id: 'acme',
      catalogCompatible: true,
      catalogLogo: 'data:image/png;base64,iVBORw0KGgo=',
      color: '#123456',
      initial: 'A',
      keyPlaceholder: 'ak-...',
    });
    const withOpenai = store.offeredProviderDefs('subscriptions', (id) => id === 'openai');
    expect(withOpenai[0]).toMatchObject({
      id: 'openai',
      subscriptionClosedNote: expect.any(String),
    });
    expect(store.offeredProviderDefs('local', () => true)).toEqual([]);
  });

  it('finds the saved connection of a catalog provider by its link, not its name', async () => {
    const store = await import('../../src/services/provider-catalog-store');
    const linked = { id: 'cp-1', alias: 'renamed', catalog_provider_id: 'acme' };
    const byHand = { id: 'cp-2', alias: 'acme', catalog_provider_id: null };
    expect(store.savedCatalogProvider('acme', [byHand, linked] as never)?.id).toBe('cp-1');
    expect(store.savedCatalogProvider('acme', [byHand] as never)).toBeUndefined();
  });

  it('flags a failed or malformed load and retries on demand', async () => {
    fetchMock.mockImplementationOnce(() => respond({ by_class: {} }));
    const store = await import('../../src/services/provider-catalog-store');
    await store.loadProviderCatalog();
    expect(store.providerCatalogFailed()).toBe(true);
    expect(store.offeredProviderDefs('byok', () => false)).toEqual([]);
    expect(store.offeredConnection('openai', 'api_key')).toBeUndefined();
    fetchMock.mockImplementationOnce(() => respond(COMPATIBLE));
    await store.loadProviderCatalog(true);
    expect(store.providerCatalogFailed()).toBe(false);
  });

  it('connects a compatible provider and surfaces the server message on failure', async () => {
    const api = await import('../../src/services/api/provider-catalog');
    fetchMock.mockImplementationOnce(() =>
      respond({ id: 'cp-1', name: 'Acme AI', provider: 'custom:cp-1' }),
    );
    await expect(api.connectCatalogProvider('acme', 'ak-123456789')).resolves.toEqual({
      id: 'cp-1',
      name: 'Acme AI',
      provider: 'custom:cp-1',
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('/api/v1/provider-catalog/acme/connect');
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      apiKey: 'ak-123456789',
    });
    fetchMock.mockImplementationOnce(() => respond({ message: 'Enter the API key' }, 400));
    await expect(api.connectCatalogProvider('acme', 'x')).rejects.toThrow('Enter the API key');
  });

  it('checks the catalog for a new version and drops cached lists when one applies', async () => {
    const api = await import('../../src/services/api/provider-catalog');
    const cache = await import('../../src/services/api/cache');
    const dropped = vi.fn();
    const stop = cache.onInvalidateAll(dropped);
    fetchMock.mockImplementationOnce(() => respond({ applied: true, enabled: true, version: 25 }));
    await expect(api.refreshModelCatalog()).resolves.toMatchObject({ applied: true, version: 25 });
    expect(String(fetchMock.mock.calls[0]![0])).toBe('/api/v1/model-catalog/refresh');
    expect((fetchMock.mock.calls[0]![1] as RequestInit).method).toBe('POST');
    expect(dropped).toHaveBeenCalledTimes(1);
    fetchMock.mockImplementationOnce(() => respond({ applied: false, enabled: true, version: 25 }));
    await api.refreshModelCatalog();
    expect(dropped).toHaveBeenCalledTimes(1);
    stop();
    fetchMock.mockImplementationOnce(() => respond({ message: 'Not Found' }, 404));
    await expect(api.refreshModelCatalog()).rejects.toThrow('Not Found');
  });
});

describe('provider catalog freshness', () => {
  it('keeps the list on screen after the API cache is dropped, and refetches on the next load', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ source: 'catalog', version: 1, providers: [] })),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const store = await import('../../src/services/provider-catalog-store');
    const { invalidateAll } = await import('../../src/services/api/cache');
    store.resetProviderCatalog();
    await store.loadProviderCatalog();
    invalidateAll();
    expect(store.providerCatalog()?.version).toBe(1);
    await store.loadProviderCatalog();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
});
