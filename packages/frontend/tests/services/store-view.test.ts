import { describe, expect, it } from 'vitest';
import type { ModelConnectionUsage, ModelItem, StoreOffer } from 'manifest-shared';
import { SUBSCRIPTION_ONLY_PROVIDERS } from 'manifest-shared';
import { PROVIDERS } from '../../src/services/providers';
import {
  connectedFirst,
  countStoreFilters,
  formatContext,
  formatTokenPrice,
  offerPrice,
  priceSummary,
  providerOptions,
  readStoreFilter,
  readStoreSort,
  writeStoreSort,
  usageSummary,
} from '../../src/services/store-view';
import { filterLines, sortRows } from '../../src/services/store-rows';
import type { StoreSort } from '../../src/services/store-view';

const offer = (over: Partial<StoreOffer> = {}): StoreOffer => ({
  provider: 'openai',
  provider_name: 'OpenAI',
  auth_type: 'api_key',
  model: 'gpt',
  input_price: 5,
  output_price: 30,
  context_window: null,
  connections: [],
  ...over,
});
const used = [{ id: 'c', label: 'Main', active: true }];
const item = (offers: StoreOffer[], over: Partial<ModelItem> = {}): ModelItem => ({
  kind: 'model',
  id: 'openai/gpt',
  name: 'GPT',
  maker: 'openai',
  maker_name: 'OpenAI',
  active: false,
  context_window: null,
  input_modalities: null,
  output_modalities: null,
  features: [],
  offers,
  ...over,
});
const usage = (over: Partial<ModelConnectionUsage>): ModelConnectionUsage => ({
  connection_id: 'c',
  provider: 'openai',
  auth_type: 'api_key',
  attempts: 1,
  succeeded: 1,
  tokens: 1000,
  cost_usd: 2,
  last_used_at: '2026-12-01T00:00:00Z',
  ...over,
});

describe('address of the page', () => {
  it('reads every filter, and leaves out what it does not know', () => {
    const query = {
      q: 'opus',
      type: ['subscription', 'free'],
      provider: 'openai',
      feature: 'tools',
      output: 'image',
      price: '1',
      context: 'big',
      connection: '',
    };
    expect(readStoreFilter(query)).toEqual({
      search: 'opus',
      authTypes: ['subscription'],
      providers: ['openai'],
      connections: [],
      features: ['tools'],
      outputs: ['image'],
      maxInputPrice: 1,
      minContext: undefined,
    });
    expect(countStoreFilters({ q: 'opus', type: ['a', 'b'], price: '1' })).toBe(3);
    expect(readStoreSort({ sort: 'price' })).toEqual({ by: 'price', desc: false });
    expect(readStoreSort({ sort: '-usage' })).toEqual({ by: 'usage', desc: true });
    expect(readStoreSort({ sort: 'color' })).toEqual({ by: 'name', desc: false });
    expect(readStoreSort({})).toEqual({ by: 'name', desc: false });
    expect(writeStoreSort({ by: 'name', desc: false })).toBeUndefined();
    expect(writeStoreSort({ by: 'name', desc: true })).toBe('-name');
    expect(writeStoreSort({ by: 'price', desc: false })).toBe('price');
  });
});

describe('prices', () => {
  it.each([
    [0, 'Free'],
    [5, '$5'],
    [2.5, '$2.50'],
    [0.075, '$0.075'],
    [0.1, '$0.10'],
  ])('writes %s as %s', (price, text) => expect(formatTokenPrice(price)).toBe(text));

  it('writes input then output', () => {
    expect(offerPrice(offer())).toBe('$5 / $30');
    expect(offerPrice(offer({ output_price: null }))).toBe('$5');
    expect(offerPrice(offer({ input_price: 0, output_price: 0 }))).toBe('Free');
    expect(offerPrice(offer({ input_price: null }))).toBe('—');
  });

  it('says what the account pays, or the lowest price to get the model', () => {
    const plan = offer({ auth_type: 'subscription', input_price: null });
    const router = offer({ provider_name: 'OpenRouter', input_price: 4 });
    expect(priceSummary(item([offer(), router]))).toEqual({
      text: '$4 / $30',
      hint: 'Per million input / output tokens, from OpenRouter',
    });
    // The account uses OpenAI, so the cheaper router is not what it pays.
    expect(priceSummary(item([offer({ connections: used }), router])).text).toBe('$5 / $30');
    expect(priceSummary(item([{ ...plan, connections: used }, router])).text).toBe('Included');
    expect(
      priceSummary(item([{ ...plan, connections: used }, offer({ connections: used })])).text,
    ).toBe('Included, or $5 / $30');
    expect(priceSummary(item([offer({ auth_type: 'local', connections: used })])).text).toBe(
      'Local',
    );
    expect(priceSummary(item([plan])).text).toBe('In a subscription');
    expect(priceSummary(item([offer({ input_price: null })])).text).toBe('—');
  });
});

describe('usage', () => {
  it('never adds dollars and tokens', () => {
    expect(usageSummary(undefined)).toBe('—');
    expect(usageSummary([usage({}), usage({ cost_usd: 1.5 })])).toBe('$3.50');
    expect(usageSummary([usage({ auth_type: 'subscription', cost_usd: null })])).toBe('1k tokens');
    expect(usageSummary([usage({}), usage({ auth_type: 'local', cost_usd: null })])).toBe(
      '$2.00 · 1k tokens',
    );
    expect(usageSummary([usage({ cost_usd: null })])).toBe('—');
    expect(usageSummary([usage({}), usage({ cost_usd: null })])).toBe('$2.00');
    expect(usageSummary([usage({ cost_usd: -1 })])).toBe('—');
  });
});

describe('list', () => {
  const cheap = item([offer({ input_price: 1 })], { id: 'cheap', context_window: 10 });
  const large = item([offer({ input_price: null })], { id: 'large', context_window: 99 });
  const plain = item([offer()], { id: 'plain' });
  const all = [plain, large, cheap];
  const USED: Record<string, object[]> = {
    plain: [{ auth_type: 'api_key', cost_usd: 2, tokens: 10 }],
    large: [{ auth_type: 'subscription', cost_usd: null, tokens: 500 }],
  };
  const order = (by: StoreSort['by'], desc = false) =>
    sortRows(
      all.map((model) => ({ item: model, offer: model.offers[0]! })),
      { by, desc },
      (row) => (USED[row.item.id] ?? []) as never,
    ).map(({ item: model }) => model.id);

  it('sorts lines both ways, a line with nothing to compare last', () => {
    expect(order('name')).toEqual(['plain', 'large', 'cheap']);
    expect(order('name', true)).toEqual(['cheap', 'large', 'plain']);
    expect(order('price')).toEqual(['cheap', 'plain', 'large']);
    expect(order('price', true)).toEqual(['plain', 'cheap', 'large']);
    expect(order('context')).toEqual(['cheap', 'large', 'plain']);
    expect(order('context', true)).toEqual(['large', 'cheap', 'plain']);
    // Dollars first, then tokens; a line the account did not use comes last.
    expect(order('usage')).toEqual(['large', 'plain', 'cheap']);
    expect(order('usage', true)).toEqual(['plain', 'large', 'cheap']);
    // The window the provider gives wins over the model's.
    const wide = { item: cheap, offer: offer({ context_window: 500 }) };
    const rows = [{ item: large, offer: large.offers[0]! }, wide];
    expect(sortRows(rows, { by: 'context', desc: true })[0]).toBe(wide);
    // Without usage to read, no line has any.
    expect(sortRows(rows, { by: 'usage', desc: true })).toEqual(rows);
  });

  it('keeps the lines of a picked connection and the lines of a picked provider', () => {
    const mine = offer({ model: 'a', connections: used });
    const other = offer({
      provider: 'groq',
      provider_name: 'Groq',
      model: 'b',
      features: [],
    } as never);
    const dear = offer({ provider: 'groq', provider_name: 'Groq', model: 'c', input_price: 99 });
    const models = [item([mine, other, dear, offer({ provider: 'xai', model: 'd' })])];
    const lines = (filter: Parameters<typeof filterLines>[1]) =>
      filterLines(models, filter).map((row) => row.offer.model);
    expect(lines({ connections: ['c'] })).toEqual(['a']);
    expect(lines({ providers: ['groq'] })).toEqual(['b', 'c']);
    expect(lines({ connections: ['c'], providers: ['groq'] })).toEqual(['a', 'b', 'c']);
    // The other filters still apply to both.
    expect(lines({ connections: ['c'], providers: ['groq'], maxInputPrice: 10 })).toEqual([
      'a',
      'b',
    ]);
  });

  it('puts the connected providers first and marks them', () => {
    const options = [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
    ];
    expect(connectedFirst(options, new Set(['b']))).toEqual([
      { value: 'b', label: 'B', note: 'Connected' },
      { value: 'a', label: 'A' },
    ]);
  });

  it('names each provider once', () => {
    expect(providerOptions([cheap, plain])).toEqual([{ value: 'openai', label: 'OpenAI' }]);
  });

  it('writes the context window', () => {
    expect(formatContext(200_000)).toBe('200k');
    expect(formatContext(null)).toBe('—');
  });
});

it('knows the same plan-only providers as the connection screens', () => {
  const listed = PROVIDERS.filter((provider) => provider.subscriptionOnly).map((p) => p.id);
  expect([...SUBSCRIPTION_ONLY_PROVIDERS].sort()).toEqual(listed.sort());
});
