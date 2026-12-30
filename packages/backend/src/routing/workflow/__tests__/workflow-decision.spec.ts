import {
  createDecisionNode,
  type DecisionAnswer,
  type WorkflowDecisionNode,
} from 'manifest-shared';
import type { RequestText } from '../workflow-body-text';
import { WorkflowRequestTexts } from '../workflow-request-texts';
import { decisionInput, runDecision } from '../workflow-decision';
import { WORKFLOW_DECISION_MAX_CHARS } from '../workflow-request';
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
  tags: {},
  texts: new WorkflowRequestTexts({ messages }, undefined, 'chat_completions'),
});
const user = (content: string) => ({ role: 'user', content });
const text = (role: RequestText['role'], message: number, value: string): RequestText => ({
  role,
  message,
  text: value,
});

describe('decisionInput', () => {
  it('sends a single user message as it is', () => {
    expect(decisionInput([text('user', 1, 'hello')])).toBe('hello');
    expect(decisionInput([text('user', 1, 'hello')], 'latest')).toBe('hello');
  });

  // Good test: the system prompt is part of what a decision is about, unless the step only
  // reads what is new.
  it('reads the system prompt with the conversation, and not with what is new', () => {
    const texts = [text('system', -1, 'be nice'), text('user', 0, 'hello')];
    expect(decisionInput(texts)).toBe('system: be nice\n\nuser: hello');
    expect(decisionInput(texts, 'conversation')).toBe('system: be nice\n\nuser: hello');
    expect(decisionInput(texts, 'latest')).toBe('hello');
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
    expect(decisionInput([text('system', 0, 'rules')])).toBe('system: rules');
  });

  it('reads what is new since the user last wrote: their message and what tools answered', () => {
    const texts = [
      text('user', 0, 'old question'),
      text('assistant', 1, 'old answer'),
      text('user', 2, 'new question'),
      text('assistant', 3, 'a call'),
      text('tool', 4, 'result'),
    ];
    expect(decisionInput(texts, 'latest')).toBe(
      'user: new question\n\nassistant: a call\n\ntool: result',
    );
  });

  it('is empty when there is nothing to read', () => {
    expect(decisionInput([])).toBe('');
    expect(decisionInput([text('user', 0, ' \n ')], 'latest')).toBe('');
  });

  // Good test: a text cut at a limit would be judged on a part of it.
  it('never cuts a text: one over the limit is not sent at all', () => {
    const fits = 'a'.repeat(WORKFLOW_DECISION_MAX_CHARS);
    expect(decisionInput([text('user', 0, fits)])).toBe(fits);
    expect(decisionInput([text('user', 0, `${fits}a`)])).toBeNull();
    const turns = [text('user', 0, 'old'), text('assistant', 1, fits)];
    expect(decisionInput(turns)).toBeNull();
    expect(decisionInput([...turns, text('user', 2, 'new')], 'latest')).toBe('new');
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
    decide.mockResolvedValue({
      answer: yes(probability),
      model: 'typesafe-ai/jev',
      tokens: 42,
      usage: { inputTokens: 40, outputTokens: 2 },
    });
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
      // The call is counted with its tokens; the gateway does not know its price.
      usage: { calls: 1, inputTokens: 40, outputTokens: 2, costUsd: null },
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

  it.each([
    ['nothing to read', [{ role: 'user', content: '  ' }], 'no_message'],
    ['no message at all', [], 'no_message'],
    ['too much to read', [user('a'.repeat(WORKFLOW_DECISION_MAX_CHARS + 1))], 'too_long'],
  ])('is unsure, without asking, about a request with %s', async (_, messages, skipped) => {
    expect(await runDecision(node(), inputOf(messages), decide)).toEqual({
      output: 'unsure',
      detail: { kind: 'predicate', verdict: 'unsure', skipped },
    });
    const choice = node({ kind: 'choice', choices: [{ value: 'a', description: '' }] });
    expect(await runDecision(choice, inputOf(messages), decide)).toEqual({
      output: 'unsure',
      detail: { kind: 'choice', verdict: 'unsure', skipped },
    });
    expect(decide).not.toHaveBeenCalled();
  });

  it('asks about what the step reads: what is new, or the whole conversation', async () => {
    decide.mockResolvedValue({ answer: yes(0.1), model: 'm' });
    const messages = [{ role: 'system', content: 'rules' }, user('old'), user('new')];
    await runDecision(node(), inputOf(messages), decide);
    await runDecision(node({ reads: 'conversation' }), inputOf(messages), decide);
    expect(decide.mock.calls.map((call) => call[2])).toEqual([
      'new',
      'system: rules\n\nuser: old\n\nuser: new',
    ]);
  });
});

describe('usage of a decision step', () => {
  it('counts the call with zero tokens when the model reports none, and nothing when it fails', async () => {
    const decide = jest.fn();
    decide.mockResolvedValueOnce({
      answer: { type: 'predicate', name: 'decision', probability: 0.9 },
      model: 'm',
    });
    const step = {
      id: 'd',
      type: 'decision',
      label: 'D',
      decision: { id: 'c1', provider: 'vercel_ai_gateway', model: null, timeoutMs: 1000 },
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
      outputs: { yes: null, unsure: null, no: null },
    } as never;
    const input = {
      metadata: {},
      headers: {},
      tags: {},
      texts: { read: () => [{ role: 'user', message: 0, text: 'hello' }] },
    } as never;
    const answered = await runDecision(step, input, decide);
    expect(answered.usage).toEqual({ calls: 1, inputTokens: 0, outputTokens: 0, costUsd: null });
    decide.mockRejectedValueOnce(new Error('timeout'));
    const failed = await runDecision(step, input, decide);
    expect(failed.usage).toBeUndefined();
  });
});
