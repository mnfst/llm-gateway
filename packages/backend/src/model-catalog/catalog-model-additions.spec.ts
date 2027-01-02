import { catalogAdditions, withCatalogNames, type ConnectionView } from './catalog-model-additions';
import { retiredFromPlan, stillServed } from './catalog-connection';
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
        entry({ id: 'draws-too', outputModalities: ['text', 'image'] }),
        entry({ id: 'slow:batch' }),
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

  const newer = entry({
    id: 'newer',
    firstSeenAt: '2026-12-10T00:00:00.000Z',
    capabilities: ['tools', 'reasoning', 'vision', 'stream', 'structured_output'],
    inputModalities: ['text', 'image'],
    outputModalities: ['text'],
  });

  it('adds what the catalog first saw after the provider gave this key its list', () => {
    const entries = [entry({ id: 'gpt-a' }), entry({ id: 'from-start' }), newer];
    const [model, ...rest] = catalogAdditions(entries, key({ listedAt: '2026-12-09T00:00:00Z' }));
    expect(rest).toEqual([]);
    expect(model).toMatchObject({
      id: 'newer',
      fromCatalog: true,
      inputPricePerToken: 0.000001,
      capabilityReasoning: true,
      capabilityCode: true,
      capabilities: ['tools', 'image', 'stream'],
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      contextWindow: 128000,
    });
    expect(model).not.toHaveProperty('contextWindowSource');
    expect(model!.qualityScore).toBeGreaterThanOrEqual(1);
  });

  it('believes the provider about a model it left out of a later list', () => {
    expect(catalogAdditions([newer], key({ listedAt: '2026-12-11T00:00:00Z' }))).toEqual([]);
    expect(catalogAdditions([newer], key({ listedAt: null }))).toHaveLength(1);
  });

  it('fills a connection that has no list at all', () => {
    const entries = [entry({ id: 'from-start' }), newer];
    expect(catalogAdditions(entries, key({ listedIds: [] }))).toHaveLength(2);
  });

  it('never guesses the models of a region', () => {
    for (const provider of ['bedrock', 'qwen']) {
      expect(catalogAdditions([newer], key({ provider, listedIds: [] }))).toEqual([]);
    }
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

describe('retiredFromPlan', () => {
  const entries = [
    entry({ id: 'gpt-old', status: 'retired' }),
    entry({ id: 'gpt-back', status: 'retired' }),
    entry({ id: 'gpt-back' }),
    entry(),
  ];

  it('is true only for a plan model every catalog entry calls retired', () => {
    const retired = (id: string) => retiredFromPlan(entries, 'subscription', id);
    expect(retired('GPT-old')).toBe(true);
    expect(retired('gpt-back')).toBe(false);
    expect(retired('gpt-new')).toBe(false);
    expect(retired('unknown')).toBe(false);
  });

  it('leaves pay-per-token lists to the provider', () => {
    expect(retiredFromPlan(entries, 'api_key', 'gpt-old')).toBe(false);
  });
});

describe('stillServed', () => {
  const entries = [
    entry({ provider: 'opencode-zen', id: 'glm-6', status: 'deprecated' }),
    entry({ provider: 'opencode-zen', id: 'glm-4', status: 'retired' }),
  ];

  it('keeps the vendor segment under the Infron namespace', () => {
    const models = [entry({ provider: 'infron', id: 'openai/gpt-4o-mini' })];
    expect(stillServed(models, 'infron', 'api_key', 'infron/openai/gpt-4o-mini')).toBe(true);
  });

  it('accepts a deprecated model under the id the gateway routes with, never a retired one', () => {
    const served = (id: string) => stillServed(entries, 'opencode-zen', 'api_key', id);
    expect(served('opencode-zen/GLM-6')).toBe(true);
    expect(served('opencode-zen/glm-4')).toBe(false);
    expect(served('opencode-zen/unknown')).toBe(false);
  });

  it('says nothing about providers that list by region', () => {
    const bedrock = [entry({ provider: 'bedrock', id: 'us.model' })];
    expect(stillServed(bedrock, 'bedrock', 'api_key', 'us.model')).toBe(false);
  });

  it('lists gateway-prefixed providers under their prefixed ids, once', () => {
    const conn = sub({ provider: 'opencode-go', listedIds: ['opencode-go/glm-6'] });
    const go = (id: string) => entry({ provider: 'opencode-go', id });
    expect(
      catalogAdditions([go('glm-6'), go('opencode-go/kimi-k4'), go('qwen-5')], conn).map(
        (m) => m.id,
      ),
    ).toEqual(['opencode-go/kimi-k4', 'opencode-go/qwen-5']);
  });
});
