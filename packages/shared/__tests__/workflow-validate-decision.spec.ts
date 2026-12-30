import { DECISION_PROVIDER_IDS, GUARDRAIL_PROVIDER_IDS } from '../src/guardrail-types';
import { WORKFLOW_DECISION_LIMITS } from '../src/workflow-decision';
import { createDecisionNode } from '../src/workflow-templates';
import { parseDecisionOutputs, parseDecisionSettings } from '../src/workflow-validate-decision';
import { WorkflowParseError } from '../src/workflow-validate-helpers';

type Raw = Record<string, unknown>;

const limits = WORKFLOW_DECISION_LIMITS;
const parse = (over: Raw = {}) => parseDecisionSettings({ kind: 'predicate', ...over }, 'Step');
const errorOf = (over: Raw): string => {
  try {
    parse(over);
  } catch (error) {
    if (error instanceof WorkflowParseError) return error.message;
    throw error;
  }
  throw new Error('expected a parse error');
};
const ref = { id: 'conn-1', provider: 'typesafe_jev' };
const option = (value: unknown, description?: unknown) => ({ value, description });

describe('parseDecisionSettings', () => {
  it('fills in the defaults, the ones a new step is created with', () => {
    const { id, type, label, outputs, ...created } = createDecisionNode('d');
    expect(parse()).toEqual(created);
    expect([id, type, label, Object.keys(outputs).length]).toEqual([
      'd',
      'decision',
      'Decision',
      3,
    ]);
  });

  it('needs to know which kind of question it asks', () => {
    expect(errorOf({ kind: undefined })).toBe(
      'Step question type must be one of: predicate, choice',
    );
    expect(errorOf({ kind: 'score' })).toBe('Step question type must be one of: predicate, choice');
    expect(parse({ kind: 'choice' }).kind).toBe('choice');
  });

  it('sits on the request unless it says otherwise', () => {
    expect(parse().place).toBe('request');
    expect(parse({ place: 'response' }).place).toBe('response');
    expect(errorOf({ place: 'both' })).toBe('Step place must be one of: request, response');
  });

  it('trims its texts and refuses the ones that are too long', () => {
    const texts = { instructions: ' Is it? ', message: ' No. ', reviewMessage: ' Wait. ' };
    expect(parse(texts)).toMatchObject({
      instructions: 'Is it?',
      message: 'No.',
      reviewMessage: 'Wait.',
    });
    expect(parse({ instructions: 'x'.repeat(limits.instructions) }).instructions).toHaveLength(
      limits.instructions,
    );
    expect(errorOf({ instructions: 'x'.repeat(limits.instructions + 1) })).toBe(
      'Step question is longer than 2000 characters',
    );
    expect(errorOf({ instructions: 3 })).toBe('Step question must be text');
    expect(errorOf({ message: 'x'.repeat(501) })).toBe(
      'Step message is longer than 500 characters',
    );
    expect(errorOf({ reviewMessage: 'x'.repeat(501) })).toBe(
      'Step review message is longer than 500 characters',
    );
  });

  describe('thresholds', () => {
    it.each([
      [{ yesAt: 2 }, { yesAt: 1, noBelow: limits.noBelowDefault }],
      [{ yesAt: -1 }, { yesAt: 0, noBelow: 0 }],
      [{ yesAt: '0.9' }, { yesAt: limits.yesAtDefault }],
      [
        { yesAt: NaN, noBelow: Infinity },
        { yesAt: 0.8, noBelow: 0.3 },
      ],
      [{ noBelow: -3 }, { noBelow: 0 }],
      [
        { yesAt: 0.5, noBelow: 0.5 },
        { yesAt: 0.5, noBelow: 0.5 },
      ],
      [
        { yesAt: 0.5, noBelow: 0.4 },
        { yesAt: 0.5, noBelow: 0.4 },
      ],
      [{ minConfidence: 5 }, { minConfidence: 1 }],
      [{ minConfidence: -5 }, { minConfidence: 0 }],
      [{ minConfidence: null }, { minConfidence: limits.minConfidenceDefault }],
    ])('reads %j as %j', (raw, expected) => {
      expect(parse(raw)).toMatchObject(expected);
    });

    it('never lets "no" start above "yes"', () => {
      expect(parse({ yesAt: 0.5, noBelow: 0.9 })).toMatchObject({ yesAt: 0.5, noBelow: 0.5 });
      // Also when only "yes" is lowered under the default of "no".
      expect(parse({ yesAt: 0.2 })).toMatchObject({ yesAt: 0.2, noBelow: 0.2 });
    });
  });

  describe('decision model', () => {
    it('has none until one is picked', () => {
      expect(parse({ decision: null }).decision).toBeNull();
      expect(parse({ decision: undefined }).decision).toBeNull();
    });

    it('keeps only its fields, with the default timeout and the model of the connection', () => {
      const decision = { ...ref, id: ' conn-1 ', name: 'Jev', api_key: 'k', onError: 'block' };
      expect(parse({ decision }).decision).toEqual({
        id: 'conn-1',
        provider: 'typesafe_jev',
        model: null,
        timeoutMs: limits.timeoutDefault,
      });
    });

    it('names another model than the one of the connection', () => {
      expect(parse({ decision: { ...ref, model: ' jev-preview ' } }).decision?.model).toBe(
        'jev-preview',
      );
      expect(parse({ decision: { ...ref, model: '  ' } }).decision?.model).toBeNull();
      expect(
        parse({ decision: { ...ref, model: 'x'.repeat(limits.model) } }).decision,
      ).toBeTruthy();
    });

    it.each(DECISION_PROVIDER_IDS)('accepts the decision provider %s', (provider) => {
      expect(parse({ decision: { ...ref, provider } }).decision?.provider).toBe(provider);
    });

    it.each([
      [1, 200],
      [200, 200],
      [1234.6, 1235],
      [30_000, 30_000],
      [99_999, 30_000],
      ['2000', 5_000],
      [NaN, 5_000],
    ])('keeps the timeout %p within its limits', (timeoutMs, expected) => {
      expect(parse({ decision: { ...ref, timeoutMs } }).decision?.timeoutMs).toBe(expected);
    });

    it.each([
      ['conn-1', 'Step decision model must be an object'],
      [['conn-1'], 'Step decision model must be an object'],
      [{ provider: 'typesafe_jev' }, 'Step decision model is missing'],
      [{ ...ref, id: '  ' }, 'Step decision model is missing'],
      [{ ...ref, id: 3 }, 'Step decision model must be text'],
      [{ ...ref, id: 'x'.repeat(129) }, 'Step decision model is longer than 128 characters'],
      [
        { ...ref, provider: 'magic' },
        `Step decision model provider must be one of: ${DECISION_PROVIDER_IDS.join(', ')}`,
      ],
      [{ id: 'conn-1' }, 'Step decision model provider must be one of'],
      [{ ...ref, model: 7 }, 'Step model must be text'],
      [{ ...ref, model: 'x'.repeat(129) }, 'Step model is longer than 128 characters'],
    ])('refuses the decision model %j', (decision, error) => {
      expect(errorOf({ decision })).toContain(error);
    });
  });

  describe('options', () => {
    const choices = (...values: unknown[]) => ({ kind: 'choice', choices: values });

    it('has none unless it is given a list', () => {
      expect(parse({ kind: 'choice' }).choices).toEqual([]);
      expect(parse({ kind: 'choice', choices: { value: 'a' } }).choices).toEqual([]);
      expect(parse({ kind: 'choice', choices: 'a,b' }).choices).toEqual([]);
    });

    it('reads names in lower case, keeps their order and only their fields', () => {
      const raw = [
        { value: ' Support ', description: ' Help with the product ', extra: 1 },
        { value: 'billing' },
      ];
      expect(parse(choices(...raw)).choices).toEqual([
        { value: 'support', description: 'Help with the product' },
        { value: 'billing', description: '' },
      ]);
    });

    it('keeps the options of a yes/no question, for when it becomes a choice again', () => {
      expect(parse({ choices: [option('a')] }).choices).toEqual([{ value: 'a', description: '' }]);
    });

    it('accepts as many options as the limit, and names as long as a branch can be', () => {
      const most = Array.from({ length: limits.choices }, (_, i) => option(`o${i}`));
      expect(parse(choices(...most)).choices).toHaveLength(limits.choices);
      expect(errorOf(choices(...most, option('one-more')))).toBe('Step: at most 8 options');
      expect(parse(choices(option('x'.repeat(32)))).choices[0].value).toHaveLength(32);
      const described = option('a', 'x'.repeat(limits.description));
      expect(parse(choices(described)).choices[0].description).toHaveLength(limits.description);
    });

    it.each(['', '  ', 'a b', '-a', '_a', 'é', 'a/b', 'x'.repeat(33), 'unsure', ' Unsure '])(
      'refuses the name %p',
      (value) => {
        const name = value.trim().toLowerCase();
        expect(errorOf(choices(option('ok'), option(value)))).toBe(
          `Step: "${name}" is not a valid option name (a-z, 0-9, "-" and "_")`,
        );
      },
    );

    it.each([
      [['a'], 'Step option must be an object'],
      [[null], 'Step option must be an object'],
      [[option(3)], 'Step option must be text'],
      [[option('x'.repeat(129))], 'Step option is longer than 128 characters'],
      [[option('a', 4)], 'Step option must be text'],
      [[option('a', 'x'.repeat(201))], 'Step option is longer than 200 characters'],
      [[option('a'), option('b'), option('a')], 'Step: two options share a name'],
      [[option('Billing'), option('billing ')], 'Step: two options share a name'],
    ])('refuses the options %j', (list, error) => {
      expect(errorOf(choices(...list))).toBe(error);
    });
  });
});

describe('parseDecisionOutputs', () => {
  const yesNo = parse();
  const choice = parse({ kind: 'choice', choices: [option('billing'), option('support')] });

  it('reads the three branches of a yes/no question, in display order', () => {
    const outputs = parseDecisionOutputs({ no: 'model', yes: 'blocked', unsure: 'review' }, yesNo);
    expect(outputs).toEqual({ yes: 'blocked', unsure: 'review', no: 'model' });
    expect(Object.keys(outputs)).toEqual(['yes', 'unsure', 'no']);
  });

  it('leaves a branch unconnected when its target is missing, empty or not a step id', () => {
    expect(parseDecisionOutputs({ yes: '', unsure: 3 }, yesNo)).toEqual({
      yes: null,
      unsure: null,
      no: null,
    });
  });

  it.each([undefined, null, 'model', 7, []])('reads %p as no branch connected', (value) => {
    expect(parseDecisionOutputs(value, yesNo)).toEqual({ yes: null, unsure: null, no: null });
  });

  it('keeps only the branches the step has now', () => {
    const saved = { billing: 'b', sales: 's', yes: 'y', next: 'n', unsure: 'm' };
    expect(parseDecisionOutputs(saved, choice)).toEqual({
      billing: 'b',
      support: null,
      unsure: 'm',
    });
    expect(parseDecisionOutputs(saved, yesNo)).toEqual({ yes: 'y', unsure: 'm', no: null });
    expect(parseDecisionOutputs(saved, parse({ place: 'response' }))).toEqual({ next: 'n' });
  });

  it('gives a choice without options its unsure branch only', () => {
    expect(parseDecisionOutputs({ unsure: 'm' }, parse({ kind: 'choice' }))).toEqual({
      unsure: 'm',
    });
  });

  it('does not take what an object inherits for a branch of an option of that name', () => {
    const named = parse({ kind: 'choice', choices: [option('constructor'), option('tostring')] });
    const inherited = Object.create({ constructor: 'elsewhere', tostring: 'elsewhere' }) as Raw;
    expect(parseDecisionOutputs(inherited, named)).toEqual({
      constructor: null,
      tostring: null,
      unsure: null,
    });
    expect(parseDecisionOutputs({ constructor: 'c' }, named)).toMatchObject({ constructor: 'c' });
  });
});
