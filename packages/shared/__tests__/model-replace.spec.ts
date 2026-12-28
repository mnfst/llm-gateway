import {
  choiceRoute,
  choicesFor,
  keyUsesModel,
  modelUseId,
  rankReplacements,
  replacedModel,
  suggestReplacement,
  modelUseRef,
  type ModelKey,
  type ModelUse,
  type ReplacementChoice,
} from '../src';

const choice = (model: string, part: Partial<ReplacementChoice> = {}): ReplacementChoice => ({
  provider: 'openai',
  authType: 'api_key',
  model,
  item_id: `openai/${model}`,
  name: model,
  provider_name: 'OpenAI',
  connections: ['c1'],
  context_window: 100,
  features: ['tools'],
  output_modalities: ['text'],
  input_price: 1,
  output_price: 2,
  compare_price: 3,
  ...part,
});
const OLD = choice('old', { compare_price: 10 });
const use: ModelUse = {
  key: 'hermes',
  where: 'tier',
  where_name: 'default',
  role: 'primary',
  position: 0,
  live: true,
  route: { provider: 'OpenAI', authType: 'api_key', model: 'old-raw', keyLabel: 'Work' },
  listed: { provider: 'openai', authType: 'api_key', model: 'old' },
  item_id: 'openai/old',
  name: 'Old',
  requests: null,
  has_params: false,
};
const key = {
  name: 'hermes',
  display_name: 'Hermes',
  platform: null,
  allowed: null,
  connections: ['c1'],
};
const names = (choices: readonly ReplacementChoice[], from = OLD) =>
  rankReplacements(from, choices).map(
    (ranked) => `${ranked.choice.model}${ranked.fits ? '' : '?'}`,
  );

describe('choicesFor', () => {
  it('keeps what the key may use, through a connection it has', () => {
    const list = [choice('a'), choice('b', { connections: ['c2'] }), choice('c')];
    expect(choicesFor(key, list).map((c) => c.model)).toEqual(['a', 'c']);
    expect(
      choicesFor({ ...key, allowed: [choiceRoute(choice('c'))] }, list).map((c) => c.model),
    ).toEqual(['c']);
  });
});

describe('rankReplacements', () => {
  it('puts what does as much first, then the same payment, then the closest price', () => {
    expect(
      names([
        choice('small', { context_window: 50 }),
        choice('no-tools', { features: [], compare_price: 10 }),
        choice('image', { output_modalities: ['image'], compare_price: 10 }),
        choice('unknown', { output_modalities: null, compare_price: 10 }),
        choice('far', { compare_price: 30 }),
        choice('plan', { authType: 'subscription', compare_price: 10 }),
        choice('near', { compare_price: 11 }),
        choice('no-price', { compare_price: null }),
        OLD,
      ]),
    ).toEqual(['near', 'far', 'no-price', 'plan', 'image?', 'no-tools?', 'unknown?', 'small?']);
  });

  it('orders by name what is equal, and suggests nothing for a model it knows nothing of', () => {
    const list = [choice('b'), choice('a', { provider_name: 'Z' }), choice('a')];
    expect(rankReplacements(undefined, list)).toEqual(
      [list[2], list[1], list[0]].map((c) => ({ choice: c, fits: false })),
    );
    const blank = choice('x', { context_window: null, output_modalities: null, features: [] });
    expect(names([choice('a', { context_window: null })], blank)).toEqual(['a']);
  });
});

describe('suggestReplacement', () => {
  it('suggests the best model that fits, never the same model elsewhere', () => {
    const elsewhere = choice('old', { provider: 'openrouter', item_id: OLD.item_id });
    const best = choice('best', { compare_price: 12 });
    expect(suggestReplacement(use, { keys: [key], choices: [OLD, elsewhere, best] })).toBe(best);
  });

  it('suggests nothing when no model does as much, or for a key it does not know', () => {
    const small = choice('small', { context_window: 1 });
    expect(suggestReplacement(use, { keys: [key], choices: [OLD, small] })).toBeNull();
    expect(suggestReplacement(use, { keys: [], choices: [OLD, choice('a')] })).toBeNull();
  });
});

it('identifies a use, and the model it stands on', () => {
  expect(replacedModel(use, [choice('a'), OLD])).toBe(OLD);
  const { live, listed, item_id, name, requests, has_params, ...ref } = use;
  expect(modelUseRef(use)).toEqual(ref);
  expect([live, listed, item_id, name, requests, has_params]).toHaveLength(6);
  expect(modelUseId(use)).not.toBe(modelUseId({ ...use, position: 1 }));
});

it('counts a key a replacement leads to as a key that uses the model', () => {
  const idle = { routes: [], named: null, redirects: [] as string[] } as unknown as ModelKey;
  expect(keyUsesModel(idle)).toBe(false);
  expect(keyUsesModel({ ...idle, redirects: ['gpt-4'] })).toBe(true);
});
