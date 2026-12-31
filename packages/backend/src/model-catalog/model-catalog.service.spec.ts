import {
  ModelCatalogService,
  MODEL_CATALOG_DEFAULT_URL,
  MODEL_CATALOG_MAX_BYTES,
} from './model-catalog.service';
import { catalogTestSigner } from './model-catalog.testing';
import { isSelfHosted } from '../common/utils/detect-self-hosted';
import { buildTelemetryConfig } from '../telemetry/telemetry.config';

jest.mock('../common/utils/detect-self-hosted', () => ({ isSelfHosted: jest.fn(() => false) }));
jest.mock('../telemetry/telemetry.config', () => ({
  buildTelemetryConfig: jest.fn(() => ({ enabled: false })),
  readManifestVersion: () => '9.9.9',
}));

const doc = (version: number) => ({
  schema_version: 1,
  version,
  generated_at: new Date(Date.UTC(2026, 11, 15, 0, version)).toISOString(),
  providers: [
    { id: 'openai', name: 'OpenAI', aliases: [], connections: [{ auth_type: 'api_key' }] },
  ],
  models: [{ provider: 'openai', auth_type: 'api_key', id: 'gpt-a', name: 'A', status: 'active' }],
});

const signer = catalogTestSigner();

/** A signed 200 for a document, or a bare response for any other status. */
function respond(status: number, body?: unknown, etag?: string) {
  if (status === 200 && body !== undefined) return signer.response(body, { etag });
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: etag ? { etag } : {},
  });
}

describe('ModelCatalogService', () => {
  let fetchMock: jest.Mock;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock;
    delete process.env.MODEL_CATALOG_DISABLED;
    delete process.env.MODEL_CATALOG_URL;
    process.env.MODEL_CATALOG_PUBLIC_KEYS = signer.publicKeys;
    (isSelfHosted as jest.Mock).mockReturnValue(false);
    (buildTelemetryConfig as jest.Mock).mockReturnValue({ enabled: false });
  });

  function service(installs: unknown = null, store: unknown = null) {
    const svc = new ModelCatalogService(installs as never, store as never);
    warn = jest
      .spyOn((svc as unknown as { logger: { warn: () => void } }).logger, 'warn')
      .mockImplementation();
    jest
      .spyOn((svc as unknown as { logger: { log: () => void } }).logger, 'log')
      .mockImplementation();
    return svc;
  }

  it('loads a catalog, then revalidates with the ETag', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(200, doc(2), '"abc"'))
      .mockResolvedValueOnce(respond(304));
    const svc = service();
    expect(await svc.refresh()).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe(MODEL_CATALOG_DEFAULT_URL);
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      'x-manifest-version': '9.9.9',
      'x-manifest-mode': 'cloud',
    });
    expect(svc.modelsFor('OpenAI', 'api_key').map((m) => m.id)).toEqual(['gpt-a']);
    expect(svc.version()).toBe(2);
    expect(svc.modelsFor('openai', 'subscription')).toEqual([]);
    expect(await svc.refresh()).toBe(false);
    expect(fetchMock.mock.calls[1][1].headers['if-none-match']).toBe('"abc"');
    expect(svc.status()).toMatchObject({
      enabled: true,
      loaded: true,
      version: 2,
      models: 1,
      providers: 1,
    });
  });

  it('never goes back to an older version', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(200, doc(5)))
      .mockResolvedValueOnce(respond(200, doc(4)));
    const svc = service();
    await svc.refresh();
    expect(await svc.refresh()).toBe(false);
    expect(svc.status().version).toBe(5);
  });

  it('orders catalogs by their signed date, so a restarted version count still applies', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(200, doc(5)))
      .mockResolvedValueOnce(respond(200, doc(5), '"later"'))
      .mockResolvedValueOnce(respond(200, { ...doc(1), generated_at: '2026-12-16T00:00:00.000Z' }));
    const svc = service();
    await svc.refresh();
    expect(await svc.refresh()).toBe(false);
    expect(await svc.refresh()).toBe(true);
    expect(fetchMock.mock.calls[2][1].headers['if-none-match']).toBe('"later"');
    expect(svc.version()).toBe(1);
  });

  it('finds the models of a provider under any of its names', async () => {
    fetchMock.mockResolvedValueOnce(
      respond(200, {
        ...doc(1),
        providers: [
          { id: 'gemini', name: 'Gemini', aliases: [], connections: [{ auth_type: 'api_key' }] },
        ],
        models: [{ ...doc(1).models[0], provider: 'gemini', id: 'gemini-a' }],
      }),
    );
    const svc = service();
    await svc.refresh();
    expect(svc.modelsFor('google', 'api_key').map((m) => m.id)).toEqual(['gemini-a']);
  });

  describe('the copy kept between restarts', () => {
    const saved = (body: string, signature = signer.sign(body)) => ({
      body,
      signature,
      etag: '"saved"',
    });

    it('starts from it when the catalog host is down', async () => {
      fetchMock.mockRejectedValue(new Error('down'));
      const store = { load: jest.fn().mockResolvedValue(saved(JSON.stringify(doc(4)))) };
      const svc = service(null, store);
      await svc.onModuleInit();
      expect(store.load).toHaveBeenCalledWith(MODEL_CATALOG_DEFAULT_URL, MODEL_CATALOG_MAX_BYTES);
      expect(svc.status()).toMatchObject({ loaded: true, version: 4 });
      const seen: number[] = [];
      svc.onChange((c) => void seen.push(c.version));
      await svc.refresh();
      expect(seen).toEqual([4]);
      expect(fetchMock.mock.calls[0][1].headers['if-none-match']).toBe('"saved"');
    });

    it('ignores one that was tampered with or cannot be read', async () => {
      fetchMock.mockResolvedValue(respond(304));
      const body = JSON.stringify(doc(4));
      const load = jest
        .fn()
        .mockResolvedValueOnce(saved(JSON.stringify(doc(9)), signer.sign(body)))
        .mockRejectedValueOnce(new Error('no table'))
        .mockResolvedValueOnce(null);
      for (let i = 0; i < 3; i++) {
        const svc = service(null, { load });
        await svc.onModuleInit();
        expect(svc.status().loaded).toBe(false);
        if (i < 2) expect(warn.mock.calls[0][0]).toContain('Could not read the saved');
      }
    });

    it('saves each new copy, and keeps running when that fails', async () => {
      const store = {
        load: jest.fn().mockResolvedValue(null),
        save: jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('full')),
      };
      const svc = service(null, store);
      fetchMock
        .mockResolvedValueOnce(respond(200, doc(1), '"1"'))
        .mockResolvedValueOnce(respond(304))
        .mockResolvedValueOnce(respond(200, doc(2)));
      await svc.refresh();
      await svc.refresh();
      expect(store.save).toHaveBeenCalledTimes(1);
      expect(store.save).toHaveBeenCalledWith(MODEL_CATALOG_DEFAULT_URL, {
        ...saved(JSON.stringify(doc(1))),
        etag: '"1"',
      });
      expect(await svc.refresh()).toBe(true);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('Could not save'));
      expect(svc.version()).toBe(2);
    });
  });

  it('keeps working on built-in lists when the host fails, warning once per outage', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(500))
      .mockRejectedValueOnce('down')
      .mockResolvedValueOnce(respond(200, { schema_version: 2 }));
    const svc = service();
    expect(await svc.refresh()).toBe(false);
    expect(await svc.refresh()).toBe(false);
    expect(svc.status()).toMatchObject({
      loaded: false,
      lastError: 'down',
      models: 0,
      version: null,
    });
    expect(svc.version()).toBeNull();
    expect(await svc.refresh()).toBe(false);
    expect(svc.status().lastError).toBe('not a version 1 model catalog');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('using built-in model lists');
    fetchMock.mockResolvedValueOnce(respond(200, doc(1)));
    await svc.refresh();
    expect(svc.status().lastError).toBeNull();
    fetchMock.mockRejectedValueOnce(new Error('again'));
    await svc.refresh();
    expect(warn.mock.calls[1][0]).toContain('keeping the previous copy');
  });

  it('does nothing when disabled and honours a custom URL', async () => {
    process.env.MODEL_CATALOG_DISABLED = 'true';
    const store = { load: jest.fn() };
    const svc = service(null, store);
    await svc.onModuleInit();
    expect(store.load).not.toHaveBeenCalled();
    expect(await svc.refresh()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(svc.status().enabled).toBe(false);
    delete process.env.MODEL_CATALOG_DISABLED;
    process.env.MODEL_CATALOG_URL = 'http://localhost:9/v1/catalog';
    expect(svc.status().url).toBe('http://localhost:9/v1/catalog');
  });

  it('shares one in-flight request and asks again only after five minutes, even when it failed', async () => {
    fetchMock.mockResolvedValue(respond(200, doc(1)));
    const svc = service();
    await Promise.all([svc.refresh(), svc.refresh()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await svc.scheduledRefresh();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const fresh = service();
    await fresh.scheduledRefresh();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
    fetchMock.mockRejectedValue(new Error('down'));
    await svc.scheduledRefresh();
    await svc.scheduledRefresh();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    now.mockRestore();
  });

  it('sends the install id only for self-hosted installs with telemetry on', async () => {
    fetchMock.mockResolvedValue(respond(304));
    const installs = { findOne: jest.fn().mockResolvedValue({ install_id: 'uuid-1' }) };
    (isSelfHosted as jest.Mock).mockReturnValue(true);
    await service(installs).refresh();
    expect(fetchMock.mock.calls[0][1].headers['x-manifest-instance']).toBeUndefined();
    expect(fetchMock.mock.calls[0][1].headers['x-manifest-mode']).toBe('selfhosted');

    (buildTelemetryConfig as jest.Mock).mockReturnValue({ enabled: true });
    await service(installs).refresh();
    expect(fetchMock.mock.calls[1][1].headers['x-manifest-instance']).toBe('uuid-1');

    await service(null).refresh();
    expect(fetchMock.mock.calls[2][1].headers['x-manifest-instance']).toBeUndefined();

    installs.findOne.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('db'));
    await service(installs).refresh();
    await service(installs).refresh();
    expect(fetchMock.mock.calls[3][1].headers['x-manifest-instance']).toBeUndefined();
    expect(fetchMock.mock.calls[4][1].headers['x-manifest-instance']).toBeUndefined();
  });
  it('refuses a catalog that is unsigned, signed by an unknown key, or tampered with', async () => {
    const svc = service();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(doc(1)), { status: 200 }));
    await svc.refresh();
    expect(svc.status().lastError).toBe('the catalog is not signed');
    const other = catalogTestSigner();
    fetchMock.mockResolvedValueOnce(other.response(doc(1)));
    await svc.refresh();
    expect(svc.status().lastError).toContain('unknown key');
    const tampered = signer.response(doc(1));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(doc(9)), { status: 200, headers: tampered.headers }),
    );
    await svc.refresh();
    expect(svc.status().lastError).toBe('the catalog signature does not match its content');
    delete process.env.MODEL_CATALOG_PUBLIC_KEYS;
    fetchMock.mockResolvedValueOnce(signer.response(doc(1)));
    await svc.refresh();
    expect(svc.status().lastError).toContain('unknown key');
    expect(svc.status().loaded).toBe(false);
  });

  it('exposes providers and tells listeners about each new version', async () => {
    const svc = service();
    expect(svc.providers()).toBeNull();
    const seen: number[] = [];
    svc.onChange((c) => void seen.push(c.version));
    svc.onChange(() => {
      throw new Error('listener bug');
    });
    fetchMock.mockResolvedValueOnce(respond(200, doc(3)));
    await svc.refresh();
    await new Promise((r) => setImmediate(r));
    expect(seen).toEqual([3]);
    expect(svc.providers()!.map((p) => p.id)).toEqual(['openai']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('listener bug'));
  });

  it('knows where to reach a provider without gateway code, with or without a catalog', async () => {
    const svc = service();
    expect(svc.provider('Vercel')?.name).toBe('Vercel AI Gateway');
    expect(svc.compatibleEndpoint('vercel')).toEqual({
      kind: 'openai',
      baseUrl: 'https://ai-gateway.vercel.sh/v1',
    });
    expect(svc.compatibleEndpoint('openai')).toBeNull();
    expect(svc.compatibleEndpoint('nobody')).toBeNull();

    const acme = { id: 'acme', name: 'Acme AI', aliases: [] };
    const connection = { auth_type: 'api_key', builtin: false, base_url: 'https://api.acme.ai' };
    const connections = [
      { ...connection, api_surfaces: ['gemini'] },
      { ...connection, api_surfaces: ['anthropic-messages'] },
    ];
    const next = { ...doc(3), providers: [{ ...acme, connections }], models: [] };
    fetchMock.mockResolvedValueOnce(respond(200, next));
    await svc.refresh();
    expect(svc.provider('vercel')).toBeNull();
    expect(svc.compatibleEndpoint('acme')).toEqual({
      kind: 'anthropic',
      baseUrl: 'https://api.acme.ai',
    });
  });
});
