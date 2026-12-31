import { assertSignedBy, PINNED_CATALOG_KEYS, trustedKeys } from './model-catalog-signature';
import { catalogTestSigner } from './model-catalog.testing';
import type { CatalogConnectionEntry, CatalogProviderEntry } from './model-catalog.types';
import { gatewayConnects, offeredProviders } from './provider-offer';
import { isSelfHosted } from '../common/utils/detect-self-hosted';

jest.mock('../common/utils/detect-self-hosted', () => ({ isSelfHosted: jest.fn(() => false) }));

function conn(extra: Partial<CatalogConnectionEntry> = {}): CatalogConnectionEntry {
  return {
    authType: 'api_key',
    label: null,
    apiSurfaces: ['openai-chat'],
    baseUrl: null,
    keyPrefix: null,
    keyUrl: null,
    builtin: true,
    closed: false,
    note: null,
    ...extra,
  };
}

function prov(
  id: string,
  connections: CatalogConnectionEntry[],
  sortOrder = 100,
): CatalogProviderEntry {
  return {
    id,
    name: id.toUpperCase(),
    aliases: [],
    kind: 'inference',
    description: null,
    logo: null,
    color: null,
    sortOrder,
    connections,
  };
}

describe('gatewayConnects', () => {
  it('knows built-in API-key, subscription and local providers', () => {
    expect(gatewayConnects('openai', 'api_key')).toBe(true);
    expect(gatewayConnects('openai', 'subscription')).toBe(true);
    expect(gatewayConnects('deepseek', 'subscription')).toBe(false);
    expect(gatewayConnects('acme', 'api_key')).toBe(false);
    expect(gatewayConnects('openai', 'local')).toBe(false);
  });

  it('offers local providers only on self-hosted installs', () => {
    expect(gatewayConnects('ollama', 'local')).toBe(false);
    (isSelfHosted as jest.Mock).mockReturnValue(true);
    expect(gatewayConnects('ollama', 'local')).toBe(true);
    expect(gatewayConnects('lmstudio', 'local')).toBe(true);
    expect(gatewayConnects('ollama', 'api_key')).toBe(false);
    (isSelfHosted as jest.Mock).mockReturnValue(false);
  });
});

describe('offeredProviders', () => {
  const hasModels = (id: string) => id !== 'no-models';

  it('offers only what the catalog lists, ordered, and how each connection connects', () => {
    const out = offeredProviders(
      [
        prov(
          'acme',
          [
            conn({
              builtin: false,
              baseUrl: 'https://api.acme.ai/v1',
              apiSurfaces: ['anthropic-messages'],
            }),
          ],
          50,
        ),
        prov(
          'openai',
          [conn(), conn({ authType: 'subscription', closed: true, note: 'Closed' })],
          10,
        ),
        prov('no-models', [
          conn({
            builtin: false,
            baseUrl: 'https://api.empty.ai/v1',
            apiSurfaces: ['openai-chat'],
          }),
        ]),
        prov('nobaseurl', [conn({ builtin: false })]),
        prov('gemini-api-only', [
          conn({ builtin: false, baseUrl: 'https://g.example/v1', apiSurfaces: ['gemini'] }),
        ]),
        prov('plan-only', [
          conn({ authType: 'subscription', builtin: false, baseUrl: 'https://p.example/v1' }),
        ]),
        prov('ghost', [conn()]),
        // This gateway has code for Ollama: a generic API never replaces it.
        prov('ollama', [conn({ builtin: false, baseUrl: 'https://o.example/v1' })]),
      ],
      hasModels,
    );
    expect(out.map((p) => p.id)).toEqual(['openai', 'acme']);
    expect(out[0]!.connections).toEqual([
      expect.objectContaining({
        authType: 'api_key',
        connect: 'builtin',
        apiSurface: null,
        modelsFromCatalog: true,
      }),
      expect.objectContaining({
        authType: 'subscription',
        connect: 'builtin',
        closed: true,
        note: 'Closed',
      }),
    ]);
    expect(out[1]!.connections[0]).toMatchObject({
      connect: 'compatible',
      apiSurface: 'anthropic-messages',
      modelsFromCatalog: true,
    });
  });

  it('never offers what the catalog leaves out, even with gateway code', () => {
    expect(offeredProviders([], hasModels)).toEqual([]);
  });

  it('leaves the list of a regional connection to its provider', () => {
    const out = offeredProviders([prov('bedrock', [conn()]), prov('openai', [conn()])], () => true);
    const fromCatalog = (id: string) =>
      out.find((p) => p.id === id)!.connections[0]!.modelsFromCatalog;
    expect(fromCatalog('bedrock')).toBe(false);
    expect(fromCatalog('openai')).toBe(true);
  });

  it('breaks order ties by name and never marks local lists as catalog lists', () => {
    (isSelfHosted as jest.Mock).mockReturnValue(true);
    const out = offeredProviders(
      [
        prov('ollama', [conn({ authType: 'local' })]),
        prov('lmstudio', [conn({ authType: 'local' })]),
      ],
      () => true,
    );
    expect(out.map((p) => p.id)).toEqual(['lmstudio', 'ollama']);
    expect(out[0]!.connections[0]!.modelsFromCatalog).toBe(false);
    (isSelfHosted as jest.Mock).mockReturnValue(false);
  });
});

describe('catalog signature', () => {
  it('trusts configured keys and skips malformed ones', () => {
    const signer = catalogTestSigner();
    const keys = trustedKeys({ MODEL_CATALOG_PUBLIC_KEYS: ` ${signer.publicKeys}, AAAA, ` });
    expect(keys.map((k) => k.id)).toEqual([...trustedKeys({}).map((k) => k.id), signer.keyId]);
    expect(() => assertSignedBy('{}', signer.sign('{}'), keys)).not.toThrow();
    expect(() => assertSignedBy('{}', null, keys)).toThrow('not signed');
    expect(() => assertSignedBy('{}', 'rsa:x:y', keys)).toThrow('not signed');
    expect(() => assertSignedBy('{}', signer.sign('{}'), [])).toThrow('no catalog signing key');
  });

  it('trusts only well-formed pinned keys when none is configured', () => {
    expect(PINNED_CATALOG_KEYS.length).toBeGreaterThan(0);
    expect(trustedKeys({})).toHaveLength(PINNED_CATALOG_KEYS.length);
  });
});
