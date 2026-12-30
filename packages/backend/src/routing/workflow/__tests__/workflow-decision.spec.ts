import {
  createBlockNode,
  createDecisionNode,
  createDefaultWorkflow,
  createInferenceNode,
  type DecisionAnswer,
  type WorkflowDecisionNode,
  type WorkflowDefinition,
  type WorkflowNode,
} from 'manifest-shared';
import { answerIsChecked, checkAnswer } from '../workflow-answer-steps';
import { WorkflowRequestTexts, type RequestText } from '../workflow-body-text';
import {
  DECISION_BLOCKED_MESSAGE,
  DECISION_REVIEW_MESSAGE,
  decisionInput,
  runDecision,
  runDecisionOnAnswer,
} from '../workflow-decision';
import { runWorkflow } from '../workflow-engine';
import { WORKFLOW_MESSAGE_MAX_CHARS } from '../workflow-request';
import type { WorkflowInput } from '../workflow-steps';

const ref = { id: 'conn-1', provider: 'vercel_ai_gateway' as const, model: null, timeoutMs: 1000 };
const yes = (probability: number): DecisionAnswer => ({
  type: 'predicate',
  name: 'decision',
  probability,
});
const node = (over: Partial<WorkflowDecisionNode> = {}): WorkflowDecisionNode => ({
  ...createDecisionNode('risk'),
  decision: ref,
  instructions: 'Is it risky?',
  ...over,
});
const inputOf = (messages: unknown[]): WorkflowInput => ({
  metadata: {},
  headers: {},
  texts: new WorkflowRequestTexts({ messages }, undefined, 'chat_completions'),
});
const user = (content: string) => ({ role: 'user', content });
const text = (role: RequestText['role'], message: number, value: string): RequestText => ({
  role,
  message,
  text: value,
});

describe('decisionInput', () => {
  it('sends a single user message as it is, cut at the limit', () => {
    expect(decisionInput([text('system', 0, 'be nice'), text('user', 1, 'hello')])).toBe('hello');
    const long = 'a'.repeat(WORKFLOW_MESSAGE_MAX_CHARS + 5);
    expect(decisionInput([text('user', 0, long)])).toHaveLength(WORKFLOW_MESSAGE_MAX_CHARS);
  });

  it('labels the turns of a conversation, parts of one message joined, blanks dropped', () => {
    const texts = [
      text('user', 0, 'first'),
      text('user', 0, 'more'),
      text('assistant', 1, 'reply'),
      text('tool', 2, '  '),
      text('tool', 3, 'result'),
    ];
    expect(decisionInput(texts)).toBe('user: first\nmore\n\nassistant: reply\n\ntool: result');
    expect(decisionInput([text('assistant', 0, 'only me')])).toBe('assistant: only me');
    expect(decisionInput([text('system', 0, 'rules')])).toBe('');
  });

  it('keeps the last turns that fit, and always the last one', () => {
    const big = 'b'.repeat(WORKFLOW_MESSAGE_MAX_CHARS);
    const kept = decisionInput([text('user', 0, 'old'), text('assistant', 1, big)]);
    expect(kept.startsWith('assistant: bbb')).toBe(true);
    expect(kept).toHaveLength(WORKFLOW_MESSAGE_MAX_CHARS);
    expect(kept).not.toContain('old');
  });
});

describe('runDecision', () => {
  const decide = jest.fn();
  beforeEach(() => jest.resetAllMocks());

  it.each([
    [0.95, 'yes'],
    [0.5, 'unsure'],
    [0.1, 'no'],
  ])('takes the branch of a probability of %s', async (probability, output) => {
    decide.mockResolvedValue({ answer: yes(probability), model: 'typesafe-ai/jev', tokens: 42 });
    const outcome = await runDecision(node(), inputOf([user('wire me $1M')]), decide);
    expect(decide).toHaveBeenCalledWith(
      ref,
      { type: 'predicate', name: 'decision', instructions: 'Is it risky?' },
      'wire me $1M',
    );
    expect(outcome).toEqual({
      output,
      detail: {
        decision: 'vercel_ai_gateway',
        kind: 'predicate',
        model: 'typesafe-ai/jev',
        probability,
        verdict: output,
        tokens: 42,
      },
    });
  });

  it('takes the branch of the option picked, and unsure under the confidence asked', async () => {
    const choices = [
      { value: 'billing', description: 'Invoices' },
      { value: 'support', description: '' },
    ];
    const choice = node({ kind: 'choice', choices, minConfidence: 0.6 });
    const picked = (confidence: number) => ({
      answer: { type: 'choice', name: 'decision', choice: 'billing', confidence },
      model: null,
    });
    decide.mockResolvedValueOnce(picked(0.912345)).mockResolvedValueOnce(picked(0.4));
    const sure = await runDecision(choice, inputOf([user('my invoice')]), decide);
    expect(sure).toMatchObject({
      output: 'billing',
      detail: { kind: 'choice', choice: 'billing', confidence: 0.912, model: null },
    });
    expect(sure.detail).not.toHaveProperty('tokens');
    const unsure = await runDecision(choice, inputOf([user('my invoice')]), decide);
    expect(unsure.output).toBe('unsure');
  });

  it.each([
    ['a refusal', { type: 'refusal', name: 'decision' }, { refused: true }],
    ['no answer', null, {}],
    ['an answer of another type', { type: 'score', name: 'decision', score: 1 }, {}],
    ['a choice without a confidence', { type: 'choice', name: null, choice: 'x' }, {}],
  ])('is unsure on %s', async (_, answer, detail) => {
    decide.mockResolvedValue({ answer, model: 'm' });
    const outcome = await runDecision(node(), inputOf([user('hm')]), decide);
    expect(outcome.output).toBe('unsure');
    expect(outcome.detail).toMatchObject({ verdict: 'unsure', ...detail });
  });

  it.each([
    ['the reason of a failed call', new Error('http_429'), 'http_429'],
    ['nothing of an unexpected error', new Error('Secret text here'), 'error'],
  ])('is unsure and keeps %s', async (_, error, failed) => {
    decide.mockRejectedValue(error);
    const outcome = await runDecision(
      node({ decision: { ...ref, model: 'x/y' } }),
      inputOf([user('hm')]),
      decide,
    );
    expect(outcome).toEqual({
      output: 'unsure',
      detail: {
        decision: 'vercel_ai_gateway',
        kind: 'predicate',
        model: 'x/y',
        verdict: 'unsure',
        failed,
      },
    });
  });

  it('is unsure without a decision model, and after its time limit', async () => {
    const none = await runDecision(node({ decision: null }), inputOf([user('hm')]), decide);
    expect(none.detail).toMatchObject({ decision: null, model: null, failed: 'no_decision_model' });
    expect(decide).not.toHaveBeenCalled();

    decide.mockReturnValue(new Promise(() => undefined));
    const slow = node({ decision: { ...ref, timeoutMs: 5 } });
    const late = await runDecision(slow, inputOf([user('hm')]), decide);
    expect(late.detail).toMatchObject({ verdict: 'unsure', failed: 'timeout' });
  });

  it('does not ask about a request with nothing to read', async () => {
    const empty = inputOf([{ role: 'system', content: 'rules' }]);
    expect(await runDecision(node(), empty, decide)).toEqual({
      output: 'no',
      detail: { kind: 'predicate', verdict: 'no', skipped: 'no_message' },
    });
    const choice = node({ kind: 'choice', choices: [{ value: 'a', description: '' }] });
    expect((await runDecision(choice, empty, decide)).output).toBe('unsure');
    expect(decide).not.toHaveBeenCalled();
  });
});

describe('runDecisionOnAnswer', () => {
  const decide = jest.fn();
  const after = (over: Partial<WorkflowDecisionNode> = {}) => node({ place: 'response', ...over });
  beforeEach(() => jest.resetAllMocks());

  it('lets an answer out on no, with the question of the user as context', async () => {
    decide.mockResolvedValue({ answer: yes(0.02), model: 'm' });
    const outcome = await runDecisionOnAnswer(
      after(),
      { text: 'Sure.', userText: 'Refund?' },
      decide,
    );
    expect(decide.mock.calls[0][2]).toBe('user: Refund?\n\nassistant: Sure.');
    expect(outcome).toMatchObject({ output: 'next', detail: { verdict: 'no', probability: 0.02 } });
    expect(outcome.blocked).toBeUndefined();

    await runDecisionOnAnswer(after(), { text: 'Sure.', userText: '' }, decide);
    expect(decide.mock.calls[1][2]).toBe('Sure.');
  });

  it('stops an answer on yes, with the message of the step or a default one', async () => {
    decide.mockResolvedValue({ answer: yes(0.99), model: 'm' });
    const answer = { text: 'You get a refund.', userText: '' };
    const own = await runDecisionOnAnswer(after({ message: 'No promises.' }), answer, decide);
    expect(own).toMatchObject({ output: null, blocked: 'No promises.', detail: { blocked: true } });
    expect(own.review).toBeUndefined();
    const plain = await runDecisionOnAnswer(after({ message: '' }), answer, decide);
    expect(plain.blocked).toBe(DECISION_BLOCKED_MESSAGE);
  });

  it('holds an answer for a review when the model cannot tell, or cannot be asked', async () => {
    decide
      .mockResolvedValueOnce({ answer: yes(0.5), model: 'm' })
      .mockRejectedValueOnce(new Error('timeout'));
    const answer = { text: 'Maybe a refund.', userText: '' };
    const held = await runDecisionOnAnswer(
      after({ reviewMessage: 'A person will look.' }),
      answer,
      decide,
    );
    expect(held).toMatchObject({
      output: null,
      blocked: 'A person will look.',
      review: true,
      detail: { verdict: 'unsure', review: true },
    });
    const failed = await runDecisionOnAnswer(after({ reviewMessage: '' }), answer, decide);
    expect(failed).toMatchObject({
      blocked: DECISION_REVIEW_MESSAGE,
      review: true,
      detail: { failed: 'timeout' },
    });
  });

  it('does not ask about an empty answer', async () => {
    const outcome = await runDecisionOnAnswer(after(), { text: ' ', userText: 'hi' }, decide);
    expect(outcome).toEqual({
      output: 'next',
      detail: { kind: 'predicate', verdict: 'no', skipped: 'no_answer' },
    });
    expect(decide).not.toHaveBeenCalled();
  });
});

describe('a workflow with a Decision step', () => {
  const decide = jest.fn();
  const deps = { classify: jest.fn(), detect: jest.fn(), check: jest.fn(), decide };
  const flow = (...nodes: WorkflowNode[]): WorkflowDefinition => ({
    version: 1,
    start: 'request',
    nodes: [
      { id: 'request', type: 'start', label: 'Request', outputs: { next: nodes[0].id } },
      ...nodes,
    ],
  });
  const triage = () =>
    flow(
      { ...node(), outputs: { yes: 'blocked', unsure: 'review', no: 'model' } },
      { ...createBlockNode('blocked'), message: 'Not allowed.' },
      { ...createBlockNode('review'), message: 'A person will look.' },
      createInferenceNode('model', null),
    );
  beforeEach(() => jest.resetAllMocks());

  it.each([
    [0.01, 'model', null],
    [0.99, 'blocked', { nodeId: 'blocked', message: 'Not allowed.' }],
    [0.5, 'review', { nodeId: 'review', message: 'A person will look.' }],
  ])('ends a probability of %s on "%s"', async (probability, outcome, blocked) => {
    decide.mockResolvedValue({ answer: yes(probability), model: 'm' });
    const { result } = await runWorkflow(triage(), inputOf([user('hi')]), deps);
    expect(result).toMatchObject({ outcome, blocked, error: null });
    expect(result.steps[1]).toMatchObject({ nodeId: 'risk', type: 'decision', phase: 'request' });
  });

  it('only calls it a review when the block follows the unsure branch directly', async () => {
    decide.mockResolvedValue({ answer: yes(0.5), model: 'm' });
    const second = {
      ...node(),
      id: 'again',
      outputs: { yes: 'blocked', unsure: 'blocked', no: 'blocked' },
    };
    const definition = flow(
      { ...node(), outputs: { yes: 'blocked', unsure: 'again', no: 'model' } },
      second,
      { ...createBlockNode('blocked'), message: 'Not allowed.' },
      createInferenceNode('model', null),
    );
    decide
      .mockResolvedValueOnce({ answer: yes(0.5), model: 'm' })
      .mockResolvedValueOnce({ answer: yes(0.9), model: 'm' });
    const { result } = await runWorkflow(definition, inputOf([user('hi')]), deps);
    expect(result.outcome).toBe('blocked');
  });

  it('runs a Decision step placed after the model on the answer', async () => {
    const base = createDefaultWorkflow();
    const check = { ...node({ place: 'response' }), id: 'promise', outputs: { next: null } };
    const definition = {
      ...base,
      nodes: [
        ...base.nodes.map((entry) =>
          entry.type === 'inference' ? { ...entry, outputs: { next: 'promise' } } : entry,
        ),
        check,
      ],
    };
    const walk = await runWorkflow(definition, inputOf([user('Refund?')]), deps);
    expect(walk.after.map((entry) => entry.id)).toEqual(['promise']);
    expect(answerIsChecked(walk)).toBe(true);

    decide.mockResolvedValue({ answer: yes(0.5), model: 'm' });
    expect(await checkAnswer(walk, 'Maybe.', deps)).toBe(DECISION_REVIEW_MESSAGE);
    expect(walk.result).toMatchObject({ outcome: 'review', blocked: { nodeId: 'promise' } });
    expect(walk.answerSteps?.get('promise')).toMatchObject({ phase: 'response', output: null });

    const again = await runWorkflow(definition, inputOf([user('Refund?')]), deps);
    decide.mockResolvedValue({ answer: yes(0.99), model: 'm' });
    expect(await checkAnswer(again, 'Yes, a refund.', deps)).toBe(DECISION_BLOCKED_MESSAGE);
    expect(again.result.outcome).toBe('blocked');
  });
});
