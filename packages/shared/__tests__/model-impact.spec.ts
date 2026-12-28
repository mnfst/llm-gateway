import {
  lostUses,
  modelUseId,
  withKeyLimits,
  withModelsOff,
  withoutConnection,
  type ModelUse,
  type ReplacementChoice,
} from '../src';

const choice = (model: string, connections: string[]): ReplacementChoice => ({
  provider: 'openai',
  authType: 'api_key',
  model,
  item_id: `openai/${model}`,
  name: model,
  provider_name: 'OpenAI',
  connections,
  context_window: null,
  features: [],
  output_modalities: null,
  input_price: null,
  output_price: null,
  compare_price: null,
});
const use = (model: string, over: Partial<ModelUse> = {}): ModelUse => {
  const listed = { provider: 'openai', authType: 'api_key' as const, model };
  return {
    key: 'hermes',
    where: 'tier',
    where_name: 'default',
    role: 'primary',
    position: 0,
    live: true,
    route: listed,
    listed,
    item_id: `openai/${model}`,
    name: model,
    requests: null,
    has_params: false,
    ...over,
  };
};
const key = (name: string, connections = ['c1', 'c2']) => ({
  name,
  display_name: name,
  platform: null,
  allowed: null,
  connections,
});
const ACCESS = {
  keys: [key('hermes'), key('atlas', ['c2'])],
  choices: [choice('a', ['c1']), choice('b', ['c1', 'c2']), choice('gone', [])],
};

describe('lostUses', () => {
  const uses = [
    use('a'),
    use('b', { key: 'atlas' }),
    use('a', { live: false }),
    use('gone'),
    use('a', { key: 'nobody' }),
  ];

  it('finds the live uses a model turned off leaves behind, not the broken ones', () => {
    const after = withModelsOff(ACCESS, 'c1', (model) => model !== 'a');
    expect(lostUses(uses, ACCESS, after)).toEqual([use('a')]);
    expect(lostUses(uses, ACCESS, after, new Set([modelUseId(use('a'))]))).toEqual([]);
    expect(
      lostUses(
        uses,
        ACCESS,
        withModelsOff(ACCESS, 'c1', () => false),
      ),
    ).toEqual([use('a')]);
  });

  it('follows a removed connection and a new limit', () => {
    expect(lostUses(uses, ACCESS, withoutConnection(ACCESS, 'c2'))).toEqual([
      use('b', { key: 'atlas' }),
    ]);
    const limited = withKeyLimits(ACCESS, new Map([['hermes', [use('b').listed]]]));
    expect(lostUses(uses, ACCESS, limited)).toEqual([use('a')]);
    expect(lostUses(uses, ACCESS, withKeyLimits(ACCESS, new Map([['hermes', null]])))).toEqual([]);
  });
});
