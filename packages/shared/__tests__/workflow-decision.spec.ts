import type { DecisionAnswer } from '../src/decisions';
import {
  WORKFLOW_DECISION_CHOICE_RE,
  WORKFLOW_DECISION_LIMITS,
  WORKFLOW_DECISION_PREDICATE_PORTS,
  WORKFLOW_DECISION_UNSURE,
  WORKFLOW_READS,
  decisionOutput,
  decisionPorts,
  decisionQuestion,
  type WorkflowDecisionSettings,
} from '../src/workflow-decision';

const settings = (over: Partial<WorkflowDecisionSettings> = {}): WorkflowDecisionSettings => ({
  decision: null,
  place: 'request',
  reads: 'latest',
  kind: 'predicate',
  instructions: 'Is it risky?',
  yesAt: 0.8,
  noBelow: 0.3,
  choices: [],
  minConfidence: 0.6,
  message: '',
  reviewMessage: '',
  ...over,
});
const options = (...values: string[]) => values.map((value) => ({ value, description: '' }));
const yesNo = (probability: number): DecisionAnswer => ({
  type: 'predicate',
  name: 'decision',
  probability,
});
const picks = (choice: string | boolean, over: object = {}): DecisionAnswer => ({
  type: 'choice',
  name: 'decision',
  choice,
  ...over,
});
const refusal: DecisionAnswer = { type: 'refusal', name: 'decision' };
const score: DecisionAnswer = { type: 'score', name: 'decision', score: 2, confidence: 1 };

describe('decision limits', () => {
  it('keeps the defaults inside their ranges', () => {
    const limits = WORKFLOW_DECISION_LIMITS;
    expect(limits.noBelowDefault).toBeGreaterThan(0);
    expect(limits.noBelowDefault).toBeLessThan(limits.yesAtDefault);
    expect(limits.yesAtDefault).toBeLessThanOrEqual(1);
    expect(limits.minConfidenceDefault).toBeGreaterThan(0);
    expect(limits.minConfidenceDefault).toBeLessThanOrEqual(1);
    expect(limits.timeoutDefault).toBeGreaterThanOrEqual(limits.timeoutMin);
    expect(limits.timeoutDefault).toBeLessThanOrEqual(limits.timeoutMax);
  });

  it.each(['a', '0', 'billing', 'tier-2_b', 'x'.repeat(32)])('accepts the option %p', (name) => {
    expect(WORKFLOW_DECISION_CHOICE_RE.test(name)).toBe(true);
  });

  it.each(['', 'Billing', '-a', '_a', 'a b', 'a.b', 'é', 'x'.repeat(33), 'a\n'])(
    'refuses the option %p',
    (name) => {
      expect(WORKFLOW_DECISION_CHOICE_RE.test(name)).toBe(false);
    },
  );
});

describe('what a step reads of the request', () => {
  it('is the whole conversation, or what is new since the user last wrote', () => {
    expect(WORKFLOW_READS).toEqual(['conversation', 'latest']);
  });
});

describe('decisionPorts', () => {
  it('gives a yes/no question on the request its three branches, yes first', () => {
    expect(decisionPorts(settings())).toEqual(['yes', 'unsure', 'no']);
    expect(WORKFLOW_DECISION_UNSURE).toBe('unsure');
  });

  it('answers a list of its own', () => {
    decisionPorts(settings()).push('changed');
    expect(decisionPorts(settings())).toEqual([...WORKFLOW_DECISION_PREDICATE_PORTS]);
    expect(WORKFLOW_DECISION_PREDICATE_PORTS).toEqual(['yes', 'unsure', 'no']);
  });

  it('gives a choice one branch per option, in their order, and unsure last', () => {
    const node = settings({ kind: 'choice', choices: options('support', 'billing') });
    expect(decisionPorts(node)).toEqual(['support', 'billing', 'unsure']);
  });

  it('leaves a choice without options its unsure branch', () => {
    expect(decisionPorts(settings({ kind: 'choice' }))).toEqual(['unsure']);
  });

  it('ignores the options of a yes/no question', () => {
    expect(decisionPorts(settings({ choices: options('billing') }))).toEqual([
      'yes',
      'unsure',
      'no',
    ]);
  });

  it('gives a step on the answer one way on, whatever it asks', () => {
    expect(decisionPorts(settings({ place: 'response' }))).toEqual(['next']);
    const choice = settings({ place: 'response', kind: 'choice', choices: options('a', 'b') });
    expect(decisionPorts(choice)).toEqual(['next']);
  });
});

describe('decisionQuestion', () => {
  it('asks a yes/no question, without the options', () => {
    const node = settings({ choices: options('billing') });
    expect(decisionQuestion(node)).toStrictEqual({
      type: 'predicate',
      name: 'decision',
      instructions: 'Is it risky?',
    });
  });

  it('asks a choice with its options, describing only the ones that are described', () => {
    const choices = [
      { value: 'billing', description: 'Invoices and payments' },
      { value: 'support', description: '' },
    ];
    const node = settings({ kind: 'choice', instructions: 'What is it about?', choices });
    expect(decisionQuestion(node)).toStrictEqual({
      type: 'choice',
      name: 'decision',
      instructions: 'What is it about?',
      choices: [{ value: 'billing', description: 'Invoices and payments' }, { value: 'support' }],
    });
  });

  it('asks a choice that has no option yet', () => {
    expect(decisionQuestion(settings({ kind: 'choice' }))).toMatchObject({ choices: [] });
  });
});

describe('decisionOutput', () => {
  describe('a yes/no question', () => {
    it.each([
      [1, 'yes'],
      [0.8, 'yes'],
      [0.7999, 'unsure'],
      [0.5, 'unsure'],
      [0.3, 'unsure'],
      [0.2999, 'no'],
      [0, 'no'],
    ])('sends a probability of %p to %s (yes from 0.8, no under 0.3)', (probability, port) => {
      expect(decisionOutput(settings(), yesNo(probability))).toBe(port);
    });

    it('has no unsure branch left when both thresholds meet', () => {
      const node = settings({ yesAt: 0.5, noBelow: 0.5 });
      expect(decisionOutput(node, yesNo(0.5))).toBe('yes');
      expect(decisionOutput(node, yesNo(0.4999))).toBe('no');
    });

    it('follows thresholds at the ends of the range', () => {
      expect(decisionOutput(settings({ yesAt: 0, noBelow: 0 }), yesNo(0))).toBe('yes');
      const never = settings({ yesAt: 1, noBelow: 0 });
      expect(decisionOutput(never, yesNo(0))).toBe('unsure');
      expect(decisionOutput(never, yesNo(0.9999))).toBe('unsure');
      expect(decisionOutput(never, yesNo(1))).toBe('yes');
    });

    it.each([NaN, Infinity, -Infinity])(
      'is unsure about the probability %p, which is not a number to compare',
      (probability) => {
        expect(decisionOutput(settings(), yesNo(probability))).toBe('unsure');
      },
    );

    it('is unsure about a probability that is not a number at all', () => {
      const text = { type: 'predicate', name: null, probability: '0.9' };
      expect(decisionOutput(settings(), text as unknown as DecisionAnswer)).toBe('unsure');
      const none = { type: 'predicate', name: null };
      expect(decisionOutput(settings(), none as unknown as DecisionAnswer)).toBe('unsure');
    });

    it.each([
      ['no answer', null],
      ['a refusal', refusal],
      ['the answer to a choice', picks('yes', { confidence: 1 })],
      ['a score', score],
    ])('is unsure with %s', (_what, answer) => {
      expect(decisionOutput(settings(), answer)).toBe('unsure');
    });
  });

  describe('a choice', () => {
    const node = settings({ kind: 'choice', choices: options('billing', 'support') });

    it('takes the branch of the option picked, when the model is confident enough', () => {
      expect(decisionOutput(node, picks('billing', { confidence: 0.9 }))).toBe('billing');
      expect(decisionOutput(node, picks('support', { confidence: 0.9 }))).toBe('support');
    });

    // Good test: a model that gives no confidence cannot be held to a minimum, so its pick is
    // only followed by a step that asks for none.
    it('is unsure about a pick that comes with no confidence, unless the step asks for none', () => {
      expect(decisionOutput(node, picks('billing'))).toBe('unsure');
      expect(decisionOutput(node, picks('billing', { probabilities: [] }))).toBe('unsure');
      const other = [{ value: 'support', probability: 0.1 }];
      expect(decisionOutput(node, picks('billing', { probabilities: other }))).toBe('unsure');
      const lax = { ...node, minConfidence: 0 };
      expect(decisionOutput(lax, picks('billing'))).toBe('billing');
      expect(decisionOutput(lax, picks('billing', { probabilities: other }))).toBe('billing');
      expect(decisionOutput(lax, picks('sales'))).toBe('unsure');
    });

    it.each([
      [1, 'billing'],
      [0.6, 'billing'],
      [0.5999, 'unsure'],
      [0, 'unsure'],
    ])('sends a confidence of %p to %s (unsure under 0.6)', (confidence, port) => {
      expect(decisionOutput(node, picks('billing', { confidence }))).toBe(port);
    });

    it('reads the confidence from the probability of the picked option when it is not given', () => {
      const probabilities = (billing: number) => [
        { value: 'support', probability: 1 - billing },
        { value: 'billing', probability: billing },
      ];
      expect(decisionOutput(node, picks('billing', { probabilities: probabilities(0.6) }))).toBe(
        'billing',
      );
      expect(decisionOutput(node, picks('billing', { probabilities: probabilities(0.59) }))).toBe(
        'unsure',
      );
    });

    it('prefers the confidence the model gives to the listed probability', () => {
      const low = [{ value: 'billing', probability: 0.1 }];
      const high = [{ value: 'billing', probability: 0.9 }];
      expect(decisionOutput(node, picks('billing', { confidence: 0.9, probabilities: low }))).toBe(
        'billing',
      );
      expect(decisionOutput(node, picks('billing', { confidence: 0.1, probabilities: high }))).toBe(
        'unsure',
      );
    });

    it('takes any pick when no confidence is asked for', () => {
      const lax = { ...node, minConfidence: 0 };
      expect(decisionOutput(lax, picks('billing', { confidence: 0 }))).toBe('billing');
    });

    it('is unsure when the confidence is not a number', () => {
      expect(decisionOutput(node, picks('billing', { confidence: NaN }))).toBe('unsure');
      const listed = { probabilities: [{ value: 'billing', probability: NaN }] };
      expect(decisionOutput(node, picks('billing', listed))).toBe('unsure');
    });

    it.each(['sales', 'Billing', ' billing', '', 'unsure'])(
      'is unsure about %p, which is not one of its options',
      (choice) => {
        expect(decisionOutput(node, picks(choice, { confidence: 1 }))).toBe('unsure');
      },
    );

    it('reads a true/false answer as the option of that name', () => {
      const flags = settings({ kind: 'choice', choices: options('true', 'false') });
      expect(decisionOutput(flags, picks(true, { confidence: 1 }))).toBe('true');
      expect(decisionOutput(flags, picks(true))).toBe('unsure');
      expect(decisionOutput(flags, picks(false, { confidence: 0.2 }))).toBe('unsure');
      const probabilities = [
        { value: true, probability: 0.3 },
        { value: false, probability: 0.7 },
      ];
      expect(decisionOutput(flags, picks(false, { probabilities }))).toBe('false');
      expect(decisionOutput(flags, picks(true, { probabilities }))).toBe('unsure');
      expect(decisionOutput(node, picks(true, { confidence: 1 }))).toBe('unsure');
    });

    it.each([
      ['no answer', null],
      ['a refusal', refusal],
      ['the answer to a yes/no question', yesNo(1)],
      ['a score', score],
    ])('is unsure with %s', (_what, answer) => {
      expect(decisionOutput(node, answer)).toBe('unsure');
    });

    it('is unsure about everything while it has no option', () => {
      const empty = settings({ kind: 'choice', minConfidence: 0 });
      expect(decisionOutput(empty, picks('billing', { confidence: 1 }))).toBe('unsure');
    });
  });

  it.each([
    [settings(), yesNo(0.9)],
    [settings(), null],
    [settings({ kind: 'choice', choices: options('a', 'b') }), picks('b')],
    [settings({ kind: 'choice', choices: options('a', 'b') }), picks('c')],
    [settings({ kind: 'choice', choices: options('a', 'b') }), refusal],
  ])('always takes a branch the step has (%#)', (node, answer) => {
    expect(decisionPorts(node)).toContain(decisionOutput(node, answer));
  });
});
