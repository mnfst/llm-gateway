import { describe, expect, it } from 'vitest';
import type { ModelUse, ModelUses, ReplacementChoice } from 'manifest-shared';
import {
  choiceLabel,
  choiceReason,
  chooseForAll,
  initialDraft,
  NONE,
  noneText,
  optionsFor,
  replacedText,
  replacementsOf,
  unresolvedCount,
  useText,
} from '../../src/services/model-replace';

const choice = (model: string, over: Partial<ReplacementChoice> = {}): ReplacementChoice => ({
  provider: 'openai',
  authType: 'api_key',
  model,
  item_id: `openai/${model}`,
  name: model.toUpperCase(),
  provider_name: 'OpenAI',
  connections: ['c1'],
  context_window: 100_000,
  features: ['tools'],
  output_modalities: ['text'],
  input_price: 1,
  output_price: 1,
  compare_price: 2,
  ...over,
});
const use = (over: Partial<ModelUse> = {}): ModelUse => ({
  key: 'hermes',
  where: 'tier',
  where_name: 'default',
  role: 'primary',
  position: 0,
  live: true,
  route: { provider: 'openai', authType: 'api_key', model: 'a' },
  listed: { provider: 'openai', authType: 'api_key', model: 'a' },
  item_id: 'openai/a',
  name: 'A',
  requests: null,
  has_params: false,
  ...over,
});
const key = (name: string, connections = ['c1']) => ({
  name,
  display_name: name,
  platform: null,
  allowed: null,
  connections,
});
const DATA: ModelUses = {
  uses: [use(), use({ key: 'other', role: 'fallback', position: 1 })],
  keys: [key('hermes'), key('other', ['c2'])],
  choices: [choice('a'), choice('b'), choice('c', { connections: ['c2'], context_window: 10 })],
};

describe('model replacement', () => {
  it('describes each use and each choice', () => {
    expect(useText(use())).toBe('Default routing');
    expect(useText(use({ where: 'named', where_name: 'a', requests: 1 }))).toBe(
      'Called by name as a, 1 request in 30 days',
    );
    expect(useText(use({ where: 'named', where_name: 'a', requests: null }))).toContain(
      '0 requests',
    );
    expect(useText(use({ where: 'redirect', where_name: 'openai/old' }))).toBe(
      'Requests for openai/old come here',
    );
    expect(choiceLabel(choice('b'))).toBe('B · OpenAI · Pay per use');
  });

  it('says what a choice does, lacks and costs', () => {
    const from = choice('a');
    expect(choiceReason(undefined, from)).toContain('nothing to compare');
    expect(choiceReason(from, choice('b'))).toBe('Does as much · Same price');
    const less = choice('b', {
      features: [],
      output_modalities: null,
      context_window: null,
      authType: 'subscription',
      compare_price: 0.5,
    });
    expect(choiceReason(from, less)).toBe(
      'No text, tools · Reads — tokens, not 100k · Subscription · $0.50 per million tokens, not $2',
    );
    expect(
      choiceReason({ ...from, output_modalities: null }, { ...from, compare_price: null }),
    ).toBe('Does as much');
  });

  it('starts from the suggestions and lists what each key may take', () => {
    expect(optionsFor(use(), DATA).map(({ choice }) => choice.model)).toEqual(['b']);
    expect(optionsFor(use({ key: 'gone' }), DATA)).toEqual([]);
    const draft = initialDraft(DATA);
    expect(Object.values(draft)).toEqual(['openai::api_key::b', '']);
    expect(unresolvedCount(draft)).toBe(1);
  });

  it('gives everyone the same model when they may take it, or nothing', () => {
    const draft = initialDraft(DATA);
    expect(chooseForAll(DATA, draft, 'openai::api_key::c')).toMatchObject({ skipped: 1 });
    const none = chooseForAll(DATA, draft, NONE);
    expect(none.skipped).toBe(0);
    expect(replacementsOf(DATA, none.draft).map((r) => r.to)).toEqual([null, null]);
    expect(replacementsOf(DATA, draft)[0]).toEqual({
      key: 'hermes',
      where: 'tier',
      where_name: 'default',
      role: 'primary',
      position: 0,
      route: use().route,
      to: { provider: 'openai', authType: 'api_key', model: 'b' },
    });
  });

  it('says what no replacement means, and what was done', () => {
    expect(noneText(use())).toContain('first fallback');
    expect(noneText(use({ role: 'fallback' }))).toContain('leaves the fallbacks');
    expect(noneText(use({ where: 'named' }))).toContain('keep asking');
    expect(noneText(use({ where: 'redirect', where_name: 'x' }))).toContain('for x ask');
    const change = (duplicate: boolean, params_reset: boolean) => ({
      ...use(),
      to: null,
      duplicate,
      params_reset,
    });
    const result = (changes: ReturnType<typeof change>[]) => ({
      applied: true,
      changes,
      unresolved: [],
      undo: null,
    });
    expect(replacedText('A', result([change(false, false)]))).toBe('1 use of A replaced');
    expect(replacedText('A', result([change(true, true), change(true, true)]))).toBe(
      '2 uses of A replaced. 2 already in their rules, not repeated. 2 back to the default parameters',
    );
    expect(replacedText('A', result([change(true, false)]))).toContain('1 already in its rule');
    const named = { ...change(false, false), where: 'named' as const };
    expect(replacedText('A', result([named, change(false, false)]))).toBe('1 use of A replaced');
  });
});
