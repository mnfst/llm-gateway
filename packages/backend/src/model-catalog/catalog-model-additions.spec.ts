import { catalogAdditions, withCatalogNames, type ConnectionView } from './catalog-model-additions';
import type { CatalogModelEntry } from './model-catalog.types';

function entry(extra: Partial<CatalogModelEntry> = {}): CatalogModelEntry {
  return {
    provider: 'openai',
    authType: 'subscription',
    id: 'gpt-new',
    name: 'GPT New',
    wireId: null,
    status: 'active',
    contextWindow: null,
    maxOutputTokens: null,
    inputModalities: null,
    outputModalities: null,
    capabilities: [],
    inputPricePerToken: 0.000001,
    outputPricePerToken: 0.000002,
    firstSeenAt: null,
    params: null,
    ...extra,
  };
}

const sub = (extra: Partial<ConnectionView> = {}): ConnectionView => ({
  provider: 'openai',
  authType: 'subscription',
  listedIds: ['gpt-6-sol'],
  ...extra,
});

describe('catalogAdditions — subscriptions', () => {
  it('adds plan models the connection lacks, priced at zero with the plan window', () => {
    const [model] = catalogAdditions([entry(), entry({ id: 'GPT-6-SOL' })], sub());
    expect(model).toMatchObject({
      id: 'gpt-new',
      displayName: 'GPT New',
      provider: 'openai',
      authType: 'subscription',
      contextWindowSource: 'subscription_config',
      inputPricePerToken: 0,
      outputPricePerToken: 0,
      qualityScore: 3,
    });
    expect(model!.contextWindow).toBeGreaterThan(0);
  });

  it('sends the wire id and keeps a stated context window', () => {
    const [model] = catalogAdditions(
      [entry({ id: 'kimi-k3.1-pro', wireId: 'k3.1-pro', contextWindow: 262144 })],
      sub({ provider: 'moonshot', listedIds: [] }),
    );
    expect(model).toMatchObject({
      id: 'k3.1-pro',
      contextWindow: 262144,
      contextWindowSource: 'provider',
    });
  });

  it('skips retired, deprecated, blocked, non-text, region-limited and duplicate entries', () => {
    const out = catalogAdditions(
      [
        entry({ id: 'old', status: 'retired' }),
        entry({ id: 'leaving', status: 'deprecated' }),
        entry({ id: 'blocked' }),
        entry({ id: 'image-only', outputModalities: ['image'] }),
        entry({ id: 'speech-in', inputModalities: ['audio'] }),
        entry({ id: 'twice' }),
        entry({ id: 'TWICE' }),
      ],
      sub({ blocked: new Set(['blocked']) }),
    );
    expect(out.map((m) => m.id)).toEqual(['twice']);
    const minimax = sub({ provider: 'minimax', listedIds: [] });
    expect(catalogAdditions([entry({ id: 'MiniMax-M3.1-Flash' })], minimax)).toEqual([]);
  });

  it('counts only a dated snapshot of a listed id as listed for prefix-matched plans', () => {
    const conn = sub({ provider: 'anthropic', listedIds: ['claude-opus-4'] });
    expect(catalogAdditions([entry({ id: 'claude-opus-4-20270101' })], conn)).toEqual([]);
    expect(catalogAdditions([entry({ id: 'claude-opus-4-6' })], conn).map((m) => m.id)).toEqual([
      'claude-opus-4-6',
    ]);
    const exact = sub({ provider: 'openai', listedIds: ['gpt-6'] });
    expect(catalogAdditions([entry({ id: 'gpt-6-luna' })], exact)).toHaveLength(1);
  });

  it('adds nothing for local connections or an empty catalog', () => {
    expect(catalogAdditions([entry()], sub({ authType: 'local' }))).toEqual([]);
    expect(catalogAdditions([], sub())).toEqual([]);
  });
});

describe('catalogAdditions — pay per token', () => {
  const key = (extra: Partial<ConnectionView> = {}) =>
    sub({ authType: 'api_key', listedIds: ['gpt-a'], ...extra });

  it('adds every catalog model the connection lacks, whenever the catalog first saw it', () => {
    const out = catalogAdditions(
      [
        entry({ id: 'gpt-a' }),
        entry({ id: 'from-start', firstSeenAt: null }),
        entry({
          id: 'newer',
          firstSeenAt: '2026-12-10T00:00:00.000Z',
          capabilities: ['tools', 'reasoning', 'vision', 'stream', 'structured_output'],
          inputModalities: ['text', 'image'],
          outputModalities: ['text'],
        }),
        entry({ id: 'gone', status: 'retired' }),
      ],
      key(),
    );
    expect(out.map((m) => m.id)).toEqual(['from-start', 'newer']);
    expect(out[1]).toMatchObject({
      inputPricePerToken: 0.000001,
      capabilityReasoning: true,
      capabilityCode: true,
      capabilities: ['tools', 'image', 'stream'],
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      contextWindow: 128000,
    });
    expect(out[1]).not.toHaveProperty('contextWindowSource');
    expect(out[1]!.qualityScore).toBeGreaterThanOrEqual(1);
  });
});

describe('withCatalogNames', () => {
  const names = (
    models: Array<{ id: string; displayName: string }>,
    entries: CatalogModelEntry[],
  ) => withCatalogNames(models, entries).map((m) => m.displayName);

  it('names the models a provider lists by their id, and keeps the names it gives', () => {
    const entries = [
      entry({ id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' }),
      entry({ id: 'kimi-k3.1-pro', wireId: 'k3.1-pro', name: 'Kimi K3.1 Pro' }),
      entry({ id: 'unnamed', name: 'unnamed' }),
    ];
    const models = [
      { id: 'claude-sonnet-5-5', displayName: 'claude-sonnet-5-5' },
      { id: 'k3.1-pro', displayName: '' },
      { id: 'kimi-k3.1-pro', displayName: 'My Kimi' },
      { id: 'unnamed', displayName: 'unnamed' },
    ];
    expect(names(models, entries)).toEqual([
      'Claude Sonnet 5.5',
      'Kimi K3.1 Pro',
      'My Kimi',
      'unnamed',
    ]);
    expect(names(models, [])).toEqual(models.map((m) => m.displayName));
  });
});
