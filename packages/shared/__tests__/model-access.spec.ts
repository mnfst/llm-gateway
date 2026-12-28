import {
  allowedModelKey,
  isAllowedModel,
  isAllowedModelArray,
  isModelAllowed,
  isModelSelected,
  isModelSelection,
  type AllowedModel,
} from '../src';

const gpt: AllowedModel = { provider: 'openai', authType: 'subscription', model: 'gpt-5.5' };

describe('model selection of a connection', () => {
  it('uses every model when there is no selection', () => {
    expect(isModelSelected(null, 'anything')).toBe(true);
    expect(isModelSelected(undefined, 'anything')).toBe(true);
  });

  it('uses only the listed ids, so a model added later stays off', () => {
    const selection = { models: ['a'], initial: null };
    expect(isModelSelected(selection, 'a')).toBe(true);
    expect(isModelSelected(selection, 'new')).toBe(false);
    expect(isModelSelected({ models: [], initial: null }, 'a')).toBe(false);
  });

  it.each([
    [{ models: ['a'], initial: null }, true],
    [{ models: [], initial: ['a'] }, true],
    [{ models: ['a'] }, false],
    [{ models: [1], initial: null }, false],
    [{ models: 'a', initial: null }, false],
    [null, false],
    ['a', false],
  ])('validates %j', (value, valid) => {
    expect(isModelSelection(value)).toBe(valid);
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
