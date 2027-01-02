import type { AuthType, ProviderModelParamSpec, ProviderParamSpecCatalog } from 'manifest-shared';
import { entriesByModel, entriesByModelOrWireId } from '../param-catalog-index';

function entry(
  provider: string,
  authType: AuthType,
  model: string,
  wireId?: string,
): ProviderModelParamSpec {
  return { provider, authType, model, ...(wireId ? { wireId } : {}), params: [] };
}

const CATALOG: ProviderParamSpecCatalog = [
  entry('openai', 'api_key', 'gpt-x'),
  entry('openrouter', 'api_key', 'gpt-x'),
  entry('openai', 'subscription', 'gpt-x'),
  entry('moonshot', 'subscription', 'kimi-k3', 'k3'),
  entry('moonshot', 'api_key', 'k3'),
  entry('anthropic', 'api_key', 'claude-x', 'claude-x'),
];

describe('param catalog index', () => {
  it('answers with the entries of a model and auth type, in catalog order', () => {
    expect(entriesByModel(CATALOG, 'api_key', 'gpt-x').map((e) => e.provider)).toEqual([
      'openai',
      'openrouter',
    ]);
    expect(entriesByModel(CATALOG, 'subscription', 'gpt-x').map((e) => e.provider)).toEqual([
      'openai',
    ]);
  });

  it('does not answer to a wire id unless asked to', () => {
    expect(entriesByModel(CATALOG, 'subscription', 'k3')).toEqual([]);
    expect(entriesByModelOrWireId(CATALOG, 'subscription', 'k3')).toEqual([CATALOG[3]]);
    expect(entriesByModelOrWireId(CATALOG, 'subscription', 'kimi-k3')).toEqual([CATALOG[3]]);
  });

  it('lists an entry once when its wire id is its model', () => {
    expect(entriesByModelOrWireId(CATALOG, 'api_key', 'claude-x')).toEqual([CATALOG[5]]);
  });

  it('answers with nothing for a model the catalog does not list', () => {
    expect(entriesByModel(CATALOG, 'api_key', 'missing')).toEqual([]);
    expect(entriesByModelOrWireId(CATALOG, 'local', 'gpt-x')).toEqual([]);
    expect(entriesByModel([], 'api_key', 'gpt-x')).toEqual([]);
  });

  it('finds what a scan of the catalog finds', () => {
    for (const authType of ['api_key', 'subscription', 'local'] as const) {
      for (const name of ['gpt-x', 'k3', 'kimi-k3', 'claude-x', 'missing']) {
        expect(entriesByModel(CATALOG, authType, name)).toEqual(
          CATALOG.filter((e) => e.authType === authType && e.model === name),
        );
        expect(entriesByModelOrWireId(CATALOG, authType, name)).toEqual(
          CATALOG.filter((e) => e.authType === authType && (e.model === name || e.wireId === name)),
        );
      }
    }
  });

  it('keeps one index per catalog', () => {
    const other: ProviderParamSpecCatalog = [entry('xai', 'api_key', 'gpt-x')];
    expect(entriesByModel(other, 'api_key', 'gpt-x')).toEqual([other[0]]);
    expect(entriesByModel(CATALOG, 'api_key', 'gpt-x')).toHaveLength(2);
  });

  it('reads a catalog once, however many lookups follow', () => {
    let walks = 0;
    const catalog = new Proxy([entry('openai', 'api_key', 'gpt-x', 'x')], {
      get(target, property, receiver) {
        if (property === Symbol.iterator) walks++;
        return Reflect.get(target, property, receiver) as unknown;
      },
    }) as ProviderParamSpecCatalog;

    expect(entriesByModel(catalog, 'api_key', 'gpt-x')).toHaveLength(1);
    expect(entriesByModel(catalog, 'api_key', 'missing')).toHaveLength(0);
    expect(entriesByModelOrWireId(catalog, 'api_key', 'x')).toHaveLength(1);
    expect(entriesByModelOrWireId(catalog, 'subscription', 'gpt-x')).toHaveLength(0);

    expect(walks).toBe(1);
  });
});
