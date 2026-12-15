import type { ProviderModelParamSpec } from 'manifest-shared';
import {
  listSubscriptionCatalogModels,
  parseModelListingFields,
} from './modelparams-model-listing';

const param = {
  path: 'temperature',
  type: 'number',
  label: 'T',
  description: 'd',
  group: 'sampling',
};

function entry(overrides: Partial<ProviderModelParamSpec>): ProviderModelParamSpec {
  return {
    provider: 'moonshot',
    authType: 'subscription',
    model: 'kimi-k3.1-pro',
    params: [param],
    ...overrides,
  } as ProviderModelParamSpec;
}

describe('parseModelListingFields', () => {
  it('keeps the wire id, status, context window and modalities', () => {
    expect(
      parseModelListingFields({
        wireId: 'k3.1-pro',
        status: 'active',
        contextWindow: 1048576,
        modalities: { input: ['text', 'image', 'video', 'pdf'], output: ['text'] },
      }),
    ).toEqual({
      wireId: 'k3.1-pro',
      status: 'active',
      contextWindow: 1048576,
      inputModalities: ['text', 'image', 'video'],
      outputModalities: ['text'],
    });
  });

  it('drops malformed values instead of failing the entry', () => {
    expect(
      parseModelListingFields({
        wireId: 'has space',
        contextWindow: 0,
        modalities: { input: ['pdf'], output: 'text' },
      }),
    ).toEqual({});
    expect(parseModelListingFields({ contextWindow: 1.5, modalities: 'text' })).toEqual({});
    expect(parseModelListingFields({ wireId: 42, contextWindow: '1000' })).toEqual({});
  });

  it('treats an unknown status as retired so the model is never offered', () => {
    expect(parseModelListingFields({ status: 'sunset' })).toEqual({ status: 'retired' });
  });

  it('removes repeated modalities', () => {
    expect(
      parseModelListingFields({ modalities: { input: ['text', 'text'], output: ['text'] } }),
    ).toEqual({ inputModalities: ['text'], outputModalities: ['text'] });
  });
});

describe('listSubscriptionCatalogModels', () => {
  it('lists active subscription entries of the provider by wire id', () => {
    const catalog = [
      entry({
        wireId: 'k3.1-pro',
        status: 'active',
        contextWindow: 1048576,
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      }),
      entry({ model: 'k4' }),
      entry({ model: 'kimi-k3', authType: 'api_key' }),
      entry({ provider: 'openai', model: 'gpt-6-sol' }),
    ];

    expect(listSubscriptionCatalogModels(catalog, 'moonshot')).toEqual([
      {
        id: 'k3.1-pro',
        contextWindow: 1048576,
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      },
      { id: 'k4' },
    ]);
  });

  it('matches the provider through its aliases', () => {
    const catalog = [entry({ provider: 'google', model: 'gemini-4-pro' })];
    expect(listSubscriptionCatalogModels(catalog, 'gemini')).toEqual([{ id: 'gemini-4-pro' }]);
  });

  it('skips retired, deprecated, templated and repeated ids', () => {
    const catalog = [
      entry({ model: 'old', status: 'retired' }),
      entry({ model: 'leaving', status: 'deprecated' }),
      entry({ model: 'regional', wireId: '{scope}.kimi' }),
      entry({ model: 'k3', wireId: 'K3' }),
      entry({ model: 'k3-copy', wireId: 'k3' }),
    ];
    expect(listSubscriptionCatalogModels(catalog, 'moonshot')).toEqual([{ id: 'K3' }]);
  });
});
