import type { DiscoveredModel } from '../../../model-discovery/model-fetcher';
import {
  contextLengthFloor,
  knownContextWindow,
  memoizedContextWindow,
} from '../model-context-length';

function model(overrides: Partial<DiscoveredModel> = {}): DiscoveredModel {
  return {
    id: 'm',
    displayName: 'M',
    provider: 'openai',
    contextWindow: 128000,
    inputPricePerToken: null,
    outputPricePerToken: null,
    capabilityReasoning: false,
    capabilityCode: false,
    qualityScore: 3,
    authType: 'api_key',
    ...overrides,
  };
}

const noModelsDev = { lookupModelCapabilities: jest.fn().mockReturnValue(null) };

describe('knownContextWindow', () => {
  it.each(['runtime', 'provider', 'subscription_config'] as const)(
    'trusts a %s window as stated',
    (source) => {
      expect(
        knownContextWindow(
          model({ contextWindow: 4096, contextWindowSource: source }),
          noModelsDev,
        ),
      ).toBe(4096);
    },
  );

  it('does not trust a window without provenance, and reads models.dev instead', () => {
    const modelsDev = {
      lookupModelCapabilities: jest.fn().mockReturnValue({ contextWindow: 1047576 }),
    };
    expect(knownContextWindow(model({ id: 'gpt-4.1', contextWindow: 128000 }), modelsDev)).toBe(
      1047576,
    );
    expect(modelsDev.lookupModelCapabilities).toHaveBeenCalledWith('openai', 'gpt-4.1');
  });

  it('is unknown when neither the model nor models.dev states a window', () => {
    expect(knownContextWindow(model(), noModelsDev)).toBeUndefined();
    const emptyEntry = { lookupModelCapabilities: jest.fn().mockReturnValue({}) };
    expect(knownContextWindow(model(), emptyEntry)).toBeUndefined();
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])('rejects a %s window', (bad) => {
    expect(
      knownContextWindow(
        model({ contextWindow: bad, contextWindowSource: 'provider' }),
        noModelsDev,
      ),
    ).toBeUndefined();
  });
});

describe('memoizedContextWindow', () => {
  it('looks each model up once', () => {
    const modelsDev = {
      lookupModelCapabilities: jest.fn().mockReturnValue({ contextWindow: 64000 }),
    };
    const windowOf = memoizedContextWindow(modelsDev);
    const m = model();
    expect(windowOf(m)).toBe(64000);
    expect(windowOf(m)).toBe(64000);
    expect(modelsDev.lookupModelCapabilities).toHaveBeenCalledTimes(1);
  });
});

describe('contextLengthFloor', () => {
  const windowOf = (m: DiscoveredModel) => (m.contextWindowSource ? m.contextWindow : undefined);

  it('takes the minimum over primary and fallbacks', () => {
    const models = [
      model({ id: 'a', contextWindow: 400000, contextWindowSource: 'provider' }),
      model({ id: 'b', contextWindow: 131072, contextWindowSource: 'provider' }),
      model({ id: 'c', contextWindow: 200000, contextWindowSource: 'provider' }),
    ];
    const routes = ['a', 'b', 'c'].map((id) => ({
      provider: 'openai',
      authType: 'api_key' as const,
      model: id,
    }));
    expect(contextLengthFloor(routes, models, windowOf)).toBe(131072);
  });

  it('only counts models of the route provider and auth type', () => {
    const models = [
      model({
        id: 'x',
        provider: 'openrouter',
        contextWindow: 1000,
        contextWindowSource: 'provider',
      }),
      model({
        id: 'x',
        authType: 'subscription',
        contextWindow: 2000,
        contextWindowSource: 'provider',
      }),
      model({ id: 'x', contextWindow: 300000, contextWindowSource: 'provider' }),
    ];
    const route = { provider: 'openai', authType: 'api_key' as const, model: 'x' };
    expect(contextLengthFloor([route], models, windowOf)).toBe(300000);
  });

  it('counts every auth type when the route pins none', () => {
    const models = [
      model({
        id: 'x',
        authType: 'subscription',
        contextWindow: 2000,
        contextWindowSource: 'provider',
      }),
      model({ id: 'x', contextWindow: 300000, contextWindowSource: 'provider' }),
    ];
    expect(
      contextLengthFloor([{ provider: 'openai', model: 'x' } as never], models, windowOf),
    ).toBe(2000);
  });

  it('is undefined with no routes or no known window', () => {
    expect(contextLengthFloor([], [model()], windowOf)).toBeUndefined();
    expect(
      contextLengthFloor(
        [{ provider: 'openai', authType: 'api_key', model: 'm' }],
        [model()],
        windowOf,
      ),
    ).toBeUndefined();
  });
});
