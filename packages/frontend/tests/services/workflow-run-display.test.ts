import { describe, expect, it } from 'vitest';
import type { WorkflowRunResult, WorkflowTraceStep } from 'manifest-shared';
import {
  answerNotSent,
  formatMs,
  plural,
  reviewNote,
  runErrorText,
  runModelLabel,
  runStatus,
  runSummary,
  stepsCost,
} from '../../src/services/workflow-run-display';

const step = (type: WorkflowTraceStep['type']): WorkflowTraceStep => ({
  nodeId: 'n',
  type,
  label: 'Step',
  phase: 'request',
  output: 'next',
  durationMs: 1,
  detail: {},
});
const run = (over: Partial<WorkflowRunResult> = {}): WorkflowRunResult => ({
  steps: [],
  outcome: 'model',
  inferenceNodeId: 'n',
  route: null,
  blocked: null,
  metadata: {},
  masked: 0,
  restored: 0,
  usage: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
  durationMs: 1,
  error: null,
  ...over,
});

describe('runErrorText', () => {
  it('says in a sentence why the answer of the model was not sent', () => {
    expect(runErrorText('answer_check_failed')).toBe(
      'The answer could not be checked, so it was not sent.',
    );
    expect(runErrorText('answer_too_long')).toBe(
      'The answer was too long to check, so it was not sent.',
    );
    expect(answerNotSent({ error: 'answer_too_long' })).toBe(true);
    expect(answerNotSent({ error: 'No model reached' })).toBe(false);
    expect(answerNotSent({ error: null })).toBe(false);
  });

  it('turns the code of a failed step into words, and keeps a sentence as it is', () => {
    expect(runErrorText('"Mask" failed (timeout).')).toBe(
      '"Mask" could not run: no answer in time.',
    );
    expect(runErrorText('"Mask" failed (http_502).')).toBe('"Mask" could not run: service error.');
    expect(runErrorText('No model reached')).toBe('No model reached');
    expect(runErrorText(null)).toBeNull();
    expect(runErrorText('')).toBeNull();
  });
});

describe('runStatus', () => {
  it.each<[Partial<WorkflowRunResult>, string, string]>([
    [{ outcome: 'model' }, 'Passed', 'ok'],
    [{ outcome: 'blocked' }, 'Blocked', 'error'],
    [{ outcome: 'review' }, 'Held for review', 'warning'],
    [{ outcome: 'error', error: 'No model reached' }, 'Could not run', 'error'],
    [{ outcome: 'error', error: 'answer_check_failed' }, 'Answer not sent', 'error'],
  ])('%j reads "%s"', (over, label, tone) => {
    expect(runStatus(run(over))).toEqual({ label, tone });
  });
});

describe('reviewNote', () => {
  it('says what became of an answer held for a person', () => {
    expect(reviewNote(run())).toBeNull();
    expect(reviewNote(run({ outcome: 'review', reviewId: 'r1' }))).toContain('kept until a person');
    expect(reviewNote(run({ outcome: 'review' }))).toContain('Nothing was kept');
  });
});

describe('runModelLabel and runSummary', () => {
  const route = { provider: 'openai', authType: 'api_key' as const, model: 'gpt-x' };

  it('names the model a run ended on', () => {
    expect(runModelLabel(run(), [])).toBe("This key's routing");
    expect(runModelLabel(run({ route }), [])).toBe('gpt-x');
    const steps = [{ ...step('inference'), label: 'Private model' }];
    expect(runSummary(run({ route, steps }), [])).toBe('Private model · gpt-x');
    expect(runSummary(run(), [])).toBe("Model · This key's routing");
  });

  it('names the step that refused the request', () => {
    const blocked = run({
      outcome: 'blocked',
      steps: [step('block')],
      blocked: { nodeId: 'n', message: 'No' },
    });
    expect(runModelLabel(blocked, [])).toBe('Blocked');
    expect(runSummary(blocked, [])).toBe('Blocked by Step');
    expect(runSummary({ ...blocked, blocked: null }, [])).toBe('Blocked by a step');
  });

  it('names the step that holds the request for review', () => {
    const held = run({
      outcome: 'review',
      steps: [step('block')],
      blocked: { nodeId: 'n', message: 'A person will look' },
    });
    expect(runModelLabel(held, [])).toBe('Held for review');
    expect(runSummary(held, [])).toBe('Held for review by Step');
    expect(runSummary({ ...held, blocked: null }, [])).toBe('Held for review by a step');
  });

  it('gives the reason of a run that broke, in words', () => {
    const broken = run({ outcome: 'error', error: 'answer_check_failed' });
    expect(runModelLabel(broken, [])).toBe('The answer could not be checked, so it was not sent.');
    expect(runSummary(broken, [])).toBe('The answer could not be checked, so it was not sent.');
  });
});

describe('stepsCost and plural', () => {
  const cost = (calls: number, costUsd: number | null) =>
    stepsCost(run({ usage: { calls, inputTokens: 0, outputTokens: 0, costUsd } }));

  it('shows small and larger amounts, and the calls when the price is unknown', () => {
    expect(cost(0, 0)).toBeNull();
    expect(cost(1, 0.00012)).toBe('$0.00012');
    expect(cost(1, 0.25)).toBe('$0.25');
    expect(cost(1, null)).toBe('1 call');
    expect(cost(2, null)).toBe('2 calls');
    expect(plural(1, 'step')).toBe('1 step');
    expect(plural(0, 'step')).toBe('0 steps');
  });
});

describe('formatMs', () => {
  it('switches to seconds from one second on', () => {
    expect(formatMs(0)).toBe('0 ms');
    expect(formatMs(41.6)).toBe('42 ms');
    expect(formatMs(999)).toBe('999 ms');
    expect(formatMs(1000)).toBe('1.0 s');
    expect(formatMs(12_340)).toBe('12.3 s');
  });
});
