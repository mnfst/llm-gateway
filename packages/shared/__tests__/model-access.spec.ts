import {
  allowedModelKey,
  applyKeyLimitChange,
  applySelectionChange,
  firstSelection,
  isAllowedModel,
  isAllowedModelArray,
  isModelAllowed,
  isModelSelected,
  isModelSelection,
  isNewModel,
  settleSelection,
  withCatalogModels,
  type AllowedModel,
} from '../src';

const gpt: AllowedModel = { provider: 'openai', authType: 'subscription', model: 'gpt-5.5' };

describe('model selection of a connection', () => {
  it('uses every model when there is no selection', () => {
    expect(isModelSelected(null, 'anything')).toBe(true);
    expect(isModelSelected(undefined, 'anything')).toBe(true);
  });

  it('uses only the listed ids, so a model added later stays off', () => {
    const selection = { models: ['a'], initial: null, known: ['a'] };
    expect(isModelSelected(selection, 'a')).toBe(true);
    expect(isModelSelected(selection, 'new')).toBe(false);
    expect(isModelSelected({ models: [], initial: null, known: [] }, 'a')).toBe(false);
  });

  it.each([
    [{ models: ['a'], initial: null, known: ['a'] }, true],
    [{ models: [], initial: ['a'], known: [] }, true],
    [{ models: ['a'], known: [] }, false],
    [{ models: ['a'], initial: null }, false],
    [{ models: [1], initial: null, known: [] }, false],
    [{ models: 'a', initial: null, known: [] }, false],
    [null, false],
    ['a', false],
  ])('validates %j', (value, valid) => {
    expect(isModelSelection(value)).toBe(valid);
  });
});

describe('applySelectionChange', () => {
  const listed = ['a', 'b', 'c'];
  const some = { models: ['a'], initial: ['a'], known: ['a', 'b'] };

  it('keeps every model, future ones included, until something is turned off', () => {
    expect(applySelectionChange(null, listed, { activate: ['a'] })).toBeNull();
    expect(applySelectionChange(undefined, listed, {})).toBeNull();
    expect(applySelectionChange(some, listed, { models: null })).toBeNull();
    expect(applySelectionChange(null, listed, { deactivate: ['a'] })).toEqual({
      models: ['b', 'c'],
      initial: null,
      known: listed,
    });
  });

  it('adds and removes, and remembers the first choice', () => {
    expect(applySelectionChange(some, listed, { activate: ['c', 'a'] })).toEqual({
      models: ['a', 'c'],
      initial: ['a'],
      known: listed,
    });
    expect(
      applySelectionChange(some, listed, { models: ['b'], deactivate: ['b'] })?.models,
    ).toEqual([]);
  });
});

describe('a choice made while connecting', () => {
  it('calls nothing new until the list of the provider is known', () => {
    const first = firstSelection(['a']);
    expect(first).toEqual({ models: ['a'], initial: ['a'], known: [] });
    expect(isNewModel(first, 'b')).toBe(false);
    const settled = settleSelection(first, ['a', 'b']);
    expect(settled).toEqual({ models: ['a'], initial: ['a'], known: ['a', 'b'] });
    expect(isNewModel(settled, 'b')).toBe(false);
    expect(isNewModel(settled, 'c')).toBe(true);
    // A later refresh leaves the choice alone.
    expect(settleSelection(settled, ['c'])).toBe(settled);
    expect(settleSelection(undefined, ['c'])).toBeNull();
    expect(isNewModel(null, 'c')).toBe(false);
  });
});

describe('what the catalog adds to a connection after a choice', () => {
  const chosen = { models: ['a'], initial: null, known: ['a', 'b'] };

  it('is on until the account turns it off', () => {
    const next = withCatalogModels(chosen, ['a', 'b', 'c']);
    expect(next).toEqual({ ...chosen, models: ['a', 'c'] });
    // Still new: the account has not seen it in a choice yet.
    expect(isNewModel(next, 'c')).toBe(true);
    expect(isModelSelected(next, 'b')).toBe(false);
  });

  it('changes nothing without a choice, before the list is known, or with nothing new', () => {
    expect(withCatalogModels(null, ['c'])).toBeNull();
    expect(withCatalogModels(undefined, ['c'])).toBeNull();
    const first = firstSelection(['a']);
    expect(withCatalogModels(first, ['c'])).toBe(first);
    expect(withCatalogModels(chosen, ['a', 'b'])).toBe(chosen);
  });
});

describe('allowed models of a key', () => {
  it('allows everything without a list and nothing with an empty one', () => {
    expect(isModelAllowed(null, gpt)).toBe(true);
    expect(isModelAllowed(undefined, gpt)).toBe(true);
    expect(isModelAllowed([], gpt)).toBe(false);
  });

  it('matches the provider in any case, and the type and model exactly', () => {
    expect(isModelAllowed([gpt], { ...gpt, provider: 'OpenAI' })).toBe(true);
    expect(isModelAllowed([gpt], { ...gpt, authType: 'api_key' })).toBe(false);
    expect(isModelAllowed([gpt], { ...gpt, model: 'GPT-5.5' })).toBe(false);
    expect(allowedModelKey(gpt)).toBe('openai::subscription::gpt-5.5');
  });

  it('validates entries', () => {
    expect(isAllowedModel(gpt)).toBe(true);
    expect(isAllowedModel({ provider: 'openai', model: 'x' })).toBe(false);
    expect(isAllowedModel(null)).toBe(false);
    expect(isAllowedModelArray([gpt])).toBe(true);
    expect(isAllowedModelArray([gpt, {}])).toBe(false);
    expect(isAllowedModelArray({})).toBe(false);
  });
});

describe('applyKeyLimitChange', () => {
  const entry = (model: string) => ({ provider: 'openai', authType: 'api_key' as const, model });
  const [a, b, c] = ['a', 'b', 'c'].map(entry);

  it('replaces or removes the limit', () => {
    expect(applyKeyLimitChange([a], [a, b], { models: [b, b] })).toEqual([b]);
    expect(applyKeyLimitChange([a], [a, b], { models: null })).toBeNull();
  });

  it('adds and removes models', () => {
    expect(applyKeyLimitChange([a], [a, b, c], { add: [b, c], remove: [a] })).toEqual([b, c]);
  });

  it('keeps a key without a limit open, until a model is removed from it', () => {
    expect(applyKeyLimitChange(null, [a, b], { add: [c] })).toBeNull();
    expect(applyKeyLimitChange(null, [a, b], { remove: [b] })).toEqual([a]);
  });
});
