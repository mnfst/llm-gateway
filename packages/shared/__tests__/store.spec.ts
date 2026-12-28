import {
  filterModelOffers,
  filterModels,
  isOfferActive,
  getModelPath,
  toPublicModel,
  lowestInputPrice,
  makerDisplayName,
  modelItemId,
  resolveModelIdentity,
  STORE_ITEM_KINDS,
  type ModelItem,
  type StoreOffer,
} from '../src';

const id = (provider: string, model: string) => modelItemId(resolveModelIdentity(provider, model));

describe('model identity', () => {
  it.each([
    ['anthropic', 'claude-opus-4-6'],
    ['openrouter', 'anthropic/claude-opus-4.6'],
    ['openrouter', 'anthropic/claude-opus-4.6:free'],
    ['bedrock', 'us.anthropic.claude-opus-4-6-v1:0'],
    ['opencode-zen', 'opencode-zen/claude-opus-4-6'],
    ['copilot', 'copilot/claude-opus-4.6'],
    ['custom:1b2c', 'custom:1b2c/anthropic/claude-opus-4.6'],
  ])('knows Claude Opus 4.6 when %s calls it %s', (provider, model) => {
    expect(id(provider, model)).toBe('anthropic/claude-opus-4-6');
  });

  it.each([
    ['groq', 'openai/gpt-oss-120b', 'openai/gpt-oss-120b'],
    ['groq', 'llama-3.3-70b-versatile', 'meta/llama-3-3-70b-versatile'],
    ['fireworks', 'accounts/fireworks/models/deepseek-v4', 'deepseek/deepseek-v4'],
    ['fireworks', 'accounts/fireworks/models/own-model', 'fireworks/own-model'],
    ['bedrock', 'eu.amazon.nova-pro-v1:0', 'amazon/nova-pro'],
    ['bedrock', 'writer.palmyra-x5', 'writer/palmyra-x5'],
    ['vertex', 'claude-opus-4-5@20251101', 'anthropic/claude-opus-4-5-20251101'],
    ['vertex', 'claude-opus-5-5@default', 'anthropic/claude-opus-5-5'],
    ['vertex', 'zai-org/glm-5.2-maas', 'zai/glm-5-2'],
    ['bedrock', 'anthropic.claude-opus-4-6-v1', 'anthropic/claude-opus-4-6'],
    ['bedrock', 'openai.gpt-oss-20b-1:0', 'openai/gpt-oss-20b'],
    ['bedrock', 'us.meta.llama3-1-70b-instruct-v1:0', 'meta/llama-3-1-70b-instruct'],
    ['fireworks', 'accounts/fireworks/models/glm-5p4', 'zai/glm-5-4'],
    ['ollama-cloud', 'deepseek-v3', 'deepseek/deepseek-v3'],
    ['huggingface', 'CohereLabs/command-a', 'cohere/command-a'],
    ['openrouter', '~sakana/fugu', 'sakana/fugu'],
    ['custom:1b2c', 'custom:1b2c/my-model', 'custom:1b2c/my-model'],
  ])('%s: %s is %s', (provider, model, expected) => {
    expect(id(provider, model)).toBe(expected);
  });

  it('keeps a dated version apart from the undated one', () => {
    expect(id('openai', 'gpt-4o-2024-08-06')).not.toBe(id('openai', 'gpt-4o'));
  });

  it('names a maker after its provider, or its own id', () => {
    expect(makerDisplayName('zai')).toBe('Z.ai');
    expect(makerDisplayName('prime-intellect')).toBe('Prime Intellect');
  });
});

const offer = (over: Partial<StoreOffer>): StoreOffer => ({
  provider: 'openai',
  provider_name: 'OpenAI',
  auth_type: 'api_key',
  model: 'gpt-5.5',
  request_model: null,
  input_price: 5,
  output_price: 30,
  context_window: 400_000,
  connections: [],
  ...over,
});
const item = (over: Partial<ModelItem>): ModelItem => ({
  kind: 'model',
  id: 'openai/gpt-5-5',
  name: 'GPT-5.5',
  maker: 'openai',
  maker_name: 'OpenAI',
  active: false,
  context_window: 400_000,
  input_modalities: ['text'],
  output_modalities: ['text'],
  features: ['tools'],
  offers: [offer({})],
  ...over,
});

const gpt = item({
  offers: [
    offer({}),
    offer({ provider: 'openrouter', provider_name: 'OpenRouter', input_price: 6 }),
    offer({ auth_type: 'subscription', input_price: null }),
  ],
});
const opus45 = item({
  id: 'anthropic/claude-opus-4-5',
  name: 'Claude Opus 4.5',
  maker: 'anthropic',
  maker_name: 'Anthropic',
  active: true,
  features: ['tools', 'vision'],
  context_window: null,
  offers: [
    offer({
      provider: 'anthropic',
      provider_name: 'Anthropic',
      model: 'claude-opus-4-5-20251105-5',
      input_price: null,
      connections: [{ id: 'c1', label: 'Main', active: true }],
    }),
  ],
});
const opus55 = item({ ...opus45, id: 'anthropic/claude-opus-5-5', name: 'Claude Opus 5.5' });
const all = [gpt, opus45, opus55];
const ids = (filter: Parameters<typeof filterModels>[1]) =>
  filterModels(all, filter).map((m) => m.id);

describe('model filters', () => {
  it('keeps everything without a filter', () => {
    expect(ids({})).toHaveLength(3);
    expect(ids({ search: ' . ' })).toHaveLength(3);
    expect(ids({ makers: [], providers: [], authTypes: [], connections: [] })).toHaveLength(3);
  });

  it('searches whatever the punctuation, and puts the exact name first', () => {
    expect(ids({ search: 'gpt 5 5' })).toEqual([gpt.id]);
    expect(ids({ search: 'opus 5.5' })).toEqual([opus55.id, opus45.id]);
    expect(ids({ search: 'openrouter' })).toEqual([gpt.id]);
    expect(ids({ search: 'pus' })).toEqual([]);
  });

  it('filters on the model', () => {
    expect(ids({ active: false })).toEqual([gpt.id]);
    expect(ids({ makers: ['openai'] })).toEqual([gpt.id]);
    expect(ids({ features: ['tools', 'vision'] })).toEqual([opus45.id, opus55.id]);
    expect(ids({ minContext: 200_000 })).toEqual([gpt.id]);
    // No source says what these return.
    expect(ids({ outputs: ['image'] })).toEqual([]);
    const images = { ...gpt, output_modalities: ['text' as const, 'image' as const] };
    expect(filterModels([images, opus45], { outputs: ['image'] })).toEqual([images]);
  });

  it('asks every offer condition of one same offer', () => {
    expect(ids({ providers: ['openrouter'], maxInputPrice: 6 })).toEqual([gpt.id]);
    // OpenAI sells it at 5, OpenRouter does not.
    expect(ids({ providers: ['openrouter'], maxInputPrice: 5 })).toEqual([]);
    expect(ids({ authTypes: ['subscription'] })).toEqual([gpt.id]);
    expect(ids({ connections: ['c1'] })).toEqual([opus45.id, opus55.id]);
    expect(ids({ maxInputPrice: 100 })).toEqual([gpt.id]);
  });

  it('gives one line per offer, each holding the filter on its own', () => {
    const lines = (filter: Parameters<typeof filterModelOffers>[1]) =>
      filterModelOffers(all, filter).map(
        ({ item, offer }) => `${item.id} ${offer.provider} ${offer.auth_type}`,
      );
    expect(lines({})).toEqual([
      'openai/gpt-5-5 openai api_key',
      'openai/gpt-5-5 openrouter api_key',
      'openai/gpt-5-5 openai subscription',
      'anthropic/claude-opus-4-5 anthropic api_key',
      'anthropic/claude-opus-5-5 anthropic api_key',
    ]);
    expect(lines({ providers: ['openrouter'] })).toEqual(['openai/gpt-5-5 openrouter api_key']);
    expect(lines({ authTypes: ['subscription'] })).toEqual(['openai/gpt-5-5 openai subscription']);
    // Active is said of the offer: the model is on with this provider.
    expect(lines({ active: true })).toEqual([
      'anthropic/claude-opus-4-5 anthropic api_key',
      'anthropic/claude-opus-5-5 anthropic api_key',
    ]);
    expect(lines({ active: false })).toHaveLength(3);
    // A word that names a provider keeps that provider's lines only.
    expect(lines({ search: 'gpt openrouter' })).toEqual(['openai/gpt-5-5 openrouter api_key']);
    expect(lines({ search: 'opus 5.5' })[0]).toBe('anthropic/claude-opus-5-5 anthropic api_key');
    expect(isOfferActive(opus45.offers[0]!)).toBe(true);
  });

  it('reads the lowest known price', () => {
    expect(lowestInputPrice(gpt)).toBe(5);
    expect(lowestInputPrice(opus45)).toBeNull();
  });
});

describe('store kinds', () => {
  it('holds models only, with no empty kind waiting for items', () => {
    expect(STORE_ITEM_KINDS).toEqual(['model']);
  });
});

describe('public catalogue', () => {
  const item: ModelItem = {
    kind: 'model',
    id: 'anthropic/claude-opus-4-6',
    name: 'Claude Opus 4.6',
    maker: 'anthropic',
    maker_name: 'Anthropic',
    active: true,
    context_window: 200000,
    input_modalities: ['text'],
    output_modalities: ['text'],
    features: ['reasoning'],
    offers: [
      {
        provider: 'anthropic',
        provider_name: 'Anthropic',
        auth_type: 'api_key',
        model: 'claude-opus-4-6',
        request_model: 'anthropic/claude-opus-4-6',
        input_price: 15,
        output_price: 75,
        context_window: 200000,
        connections: [{ id: 'conn-1', label: 'Work', active: true }],
      },
    ],
  };

  it('keeps the published facts and drops what an account adds', () => {
    const published = toPublicModel(item);
    expect(published).toEqual({
      kind: 'model',
      id: 'anthropic/claude-opus-4-6',
      name: 'Claude Opus 4.6',
      maker: 'anthropic',
      maker_name: 'Anthropic',
      context_window: 200000,
      input_modalities: ['text'],
      output_modalities: ['text'],
      features: ['reasoning'],
      offers: [
        {
          provider: 'anthropic',
          provider_name: 'Anthropic',
          auth_type: 'api_key',
          model: 'claude-opus-4-6',
          input_price: 15,
          output_price: 75,
          context_window: 200000,
        },
      ],
    });
    expect(JSON.stringify(published)).not.toMatch(/conn-1|Work|request_model|active/);
  });

  it('opens a model through the dashboard address that survives sign-up', () => {
    expect(getModelPath('anthropic/claude-opus-4-6')).toBe('/get/model/anthropic/claude-opus-4-6');
  });
});
