import { describe, expect, it } from 'vitest';
import type { ModelItem, ModelRouteUse, StoreOffer } from 'manifest-shared';
import {
  describeModel,
  modelHref,
  offerState,
  routeUseText,
  sortOffers,
} from '../../src/services/model-product';

const offer = (name: string, input_price: number | null, states: boolean[] = []) =>
  ({
    provider: name.toLowerCase(),
    provider_name: name,
    auth_type: name === 'Plan' ? 'subscription' : 'api_key',
    input_price,
    connections: states.map((active, index) => ({ id: `${name}-${index}`, label: 'x', active })),
  }) as unknown as StoreOffer;

describe('offers of a model', () => {
  it('knows what is in use, what one click turns on and what to connect', () => {
    expect(offerState(offer('A', 1, [false, true]))).toBe('active');
    expect(offerState(offer('A', 1, [false]))).toBe('ready');
    expect(offerState(offer('A', 1))).toBe('available');
  });

  it('puts them in that order, then the cheapest first, unknown prices last', () => {
    const offers = [
      offer('Unknown', null),
      offer('Plan', null),
      offer('Dear', 9),
      offer('Zed', 1),
      offer('Cheap', 1),
      offer('Off', 50, [false]),
      offer('On', 99, [true]),
      offer('Also unknown', null),
    ];
    expect(sortOffers(offers).map((o) => o.provider_name)).toEqual([
      'On',
      'Off',
      'Plan',
      'Cheap',
      'Zed',
      'Dear',
      'Also unknown',
      'Unknown',
    ]);
  });
});

describe('describeModel', () => {
  const item = (input: string[] | null, output: string[] | null) =>
    ({
      name: 'GPT-5',
      maker_name: 'OpenAI',
      input_modalities: input,
      output_modalities: output,
    }) as unknown as ModelItem;

  it('says what is published and nothing else', () => {
    expect(describeModel(item(['text', 'image', 'audio'], ['text']))).toBe(
      'GPT-5 is a model made by OpenAI. It reads text, images and audio, and answers with text.',
    );
    expect(describeModel(item(null, ['text']))).toBe('GPT-5 is a model made by OpenAI.');
    expect(describeModel(item(['text'], null))).toBe('GPT-5 is a model made by OpenAI.');
  });
});

describe('modelHref', () => {
  it('writes an address each part of which can hold anything', () => {
    expect(modelHref('openai/gpt-5')).toBe('/models/openai/gpt-5');
    expect(modelHref('acme/a b/c')).toBe('/models/acme/a%20b%2Fc');
  });
});

describe('routeUseText', () => {
  const use = (over: object) =>
    ({
      where: 'tier',
      where_name: 'default',
      role: 'primary',
      position: 0,
      live: true,
      ...over,
    }) as ModelRouteUse;

  it('names the rule, the rank of a fallback and a rule that is off', () => {
    expect(routeUseText(use({}))).toBe('Default routing');
    expect(routeUseText(use({ role: 'fallback', position: 2 }))).toBe(
      'Default routing, fallback 2',
    );
    expect(routeUseText(use({ where: 'header', where_name: 'Premium' }))).toBe(
      'Custom tier “Premium”',
    );
    expect(routeUseText(use({ where: 'specificity', where_name: 'coding' }))).toBe(
      'Coding requests',
    );
    expect(routeUseText(use({ where_name: 'legacy', live: false }))).toBe('legacy requests (off)');
  });
});
