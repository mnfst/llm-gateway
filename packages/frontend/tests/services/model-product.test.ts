import { describe, expect, it } from 'vitest';
import type { ModelItem, ModelRouteUse, StoreOffer } from 'manifest-shared';
import {
  chooseOffer,
  describeModel,
  modelLogoKey,
  findOffer,
  modelHref,
  modelView,
  OFFER_PARAM,
  offerKey,
  readModelView,
  keysUsing,
  servedBy,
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

describe('modelLogoKey', () => {
  it('keeps the name and the id of the model, without its maker', () => {
    expect(modelLogoKey({ id: 'gemini/gemma-3', name: 'Gemma 3' })).toBe('Gemma 3 gemma-3');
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

  describe('a model from one provider', () => {
    const from = { auth_type: 'api_key', provider: 'openrouter', model: 'qwen/qwen-plus' } as const;

    it('has a page and a panel view of its own', () => {
      expect(offerKey(from)).toBe('api_key:openrouter:qwen/qwen-plus');
      expect(modelHref('qwen/qwen-plus', from)).toBe(
        '/models/qwen/qwen-plus?from=api_key%3Aopenrouter%3Aqwen%2Fqwen-plus',
      );
      expect(OFFER_PARAM).toBe('from');
      expect(modelView('qwen/qwen-plus')).toBe('qwen/qwen-plus');
      const view = modelView('qwen/qwen-plus', from);
      expect(readModelView(view)).toEqual({ id: 'qwen/qwen-plus', offer: offerKey(from) });
      expect(readModelView('qwen/qwen-plus')).toEqual({ id: 'qwen/qwen-plus' });
    });

    it('is found among the offers of the model, or not at all', () => {
      const item = { offers: [from, { ...from, provider: 'alibaba' }] } as never;
      expect(findOffer(item, 'api_key:alibaba:qwen/qwen-plus')).toMatchObject({
        provider: 'alibaba',
      });
      expect(findOffer(item, 'api_key:gone:x')).toBeUndefined();
      expect(findOffer(item, undefined)).toBeUndefined();
    });

    it('served what its provider served, paid its way', () => {
      expect(servedBy(from, 'OpenRouter', 'api_key')).toBe(true);
      expect(servedBy(from, 'openrouter', 'subscription')).toBe(false);
      expect(servedBy(from, 'alibaba', 'api_key')).toBe(false);
    });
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

describe('the offer Get takes', () => {
  const maker = (offers: StoreOffer[]) => ({ maker: 'own', offers });
  it('turns on one a connection serves, before anything else', () => {
    const ready = offer('Ready', 9, [false]);
    expect(chooseOffer(maker([offer('Own', 1), ready]))).toBe(ready);
  });

  it("takes the maker's own, the cheapest of them to pay per use", () => {
    const own = offer('Own', 2);
    const cheap = offer('Cheap', 0.1);
    expect(chooseOffer(maker([cheap, own]))).toBe(own);
    const plan = { ...offer('Plan', null), provider: 'own' } as StoreOffer;
    expect(chooseOffer(maker([cheap, plan]))).toBe(plan);
  });

  it('else the cheapest to pay per use, else the first', () => {
    const cheap = offer('Cheap', 0.1);
    expect(chooseOffer(maker([offer('Dear', 4), offer('Unknown', null), cheap]))).toBe(cheap);
    const plan = offer('Plan', null);
    expect(chooseOffer(maker([plan]))).toBe(plan);
    expect(chooseOffer(maker([]))).toBeUndefined();
  });
});

describe('keysUsing', () => {
  const row = {
    item: { id: 'acme/one' },
    offer: { provider: 'openrouter', auth_type: 'api_key' },
  } as Parameters<typeof keysUsing>[0];
  const use = (key: string, item_id = 'acme/one', provider = 'OpenRouter') => ({
    key,
    item_id,
    listed: { provider, authType: 'api_key', model: 'one' },
  });
  const uses = (list: ReturnType<typeof use>[]) =>
    ({
      uses: list,
      keys: [
        { name: 'bot', display_name: 'Support bot' },
        { name: 'app', display_name: 'App' },
      ],
      choices: [],
    }) as unknown as Parameters<typeof keysUsing>[1];

  it('counts each key once, and only for this model and this provider', () => {
    expect(
      keysUsing(
        row,
        uses([use('bot'), use('bot'), use('app', 'acme/two'), use('app', 'acme/one', 'alibaba')]),
      ),
    ).toEqual({ text: '1 key', names: 'Support bot' });
    expect(keysUsing(row, uses([use('bot'), use('app')]))).toEqual({
      text: '2 keys',
      names: 'Support bot\nApp',
    });
  });

  it('answers a dash when no key uses the line, or nothing was read', () => {
    expect(keysUsing(row, uses([]))).toEqual({ text: '—', names: '' });
    expect(keysUsing(row, undefined)).toEqual({ text: '—', names: '' });
  });
});
