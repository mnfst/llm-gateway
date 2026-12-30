import { describe, expect, it } from 'vitest';
import type { WorkflowRunResult, WorkflowTraceDetail, WorkflowTraceStep } from 'manifest-shared';
import {
  runModelLabel,
  runSummary,
  stepBlocked,
  stepFailed,
  stepHeld,
  stepOutcome,
  stepWarned,
  stepsCost,
} from '../../src/services/workflow-display';

const step = (
  type: WorkflowTraceStep['type'],
  detail: WorkflowTraceDetail = {},
  output: string | null = 'next',
): WorkflowTraceStep => ({
  nodeId: 'n',
  type,
  label: 'Step',
  phase: 'request',
  output,
  durationMs: 1,
  detail,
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

describe('stepOutcome of a connected guardrail', () => {
  it.each<[string, WorkflowTraceDetail, string]>([
    ['clean', { flagged: false, categories: '' }, 'nothing flagged'],
    [
      'flagged, with categories',
      { flagged: true, categories: 'Violence, Hate', blocked: true },
      'Violence, Hate → blocked',
    ],
    [
      'flagged, without a category',
      { flagged: true, categories: '', blocked: true },
      'flagged → blocked',
    ],
    ['masked', { flagged: true, categories: 'PERSON', found: 3, action: 'mask' }, '3 masked'],
    ['removed', { flagged: true, found: 1, action: 'redact' }, '1 removed'],
    ['found', { flagged: true, found: 2, action: 'other' }, '2 found'],
    ['no count', { flagged: true, action: 'mask' }, '0 masked'],
    [
      'failed, stopped',
      { failed: 'guardrail_http_error', blocked: true },
      'guardrail http error → blocked',
    ],
    ['failed, let through', { failed: 'timeout' }, 'timeout → let through'],
  ])('%s', (_name, detail, text) => {
    expect(stepOutcome(step('guard', { guardrail: 'presidio', ...detail }))).toBe(text);
  });
});

describe('stepOutcome of the built-in patterns', () => {
  it.each<[WorkflowTraceDetail, string]>([
    [{ found: 0, action: 'mask' }, 'nothing found'],
    [{}, 'nothing found'],
    [{ found: 3, action: 'mask' }, '3 masked'],
    [{ found: 1, action: 'redact' }, '1 removed'],
    [{ found: 1, action: 'block', blocked: true }, '1 value → blocked'],
    [{ found: 2, action: 'block', blocked: true }, '2 values → blocked'],
    [{ found: 0, failed: 'timeout', blocked: true }, 'not checked → blocked'],
    [{ found: 0, failed: 'timeout' }, 'nothing found (AI detection failed)'],
    [{ found: 2, action: 'mask', failed: 'timeout' }, '2 masked (AI detection failed)'],
    [{ found: 2 }, '2 found'],
  ])('%j reads "%s"', (detail, text) => {
    expect(stepOutcome(step('guard', detail))).toBe(text);
  });
});

describe('stepOutcome of the other steps', () => {
  it('tells what an AI check answered, or why it did not', () => {
    expect(stepOutcome(step('classifier', { score: 0.934 }, 'yes'))).toBe('0.93 → yes');
    expect(stepOutcome(step('classifier', { score: null, failed: 'no_answer' }, 'no'))).toBe(
      'no answer → no',
    );
    expect(stepOutcome(step('classifier', { score: null, skipped: 'no_message' }, 'no'))).toBe(
      'skipped → no',
    );
    expect(stepOutcome(step('classifier', { score: null }, 'yes'))).toBe('yes');
  });

  it('tells a refusal and the restored values, and nothing for the rest', () => {
    expect(stepOutcome(step('block'))).toBe('blocked');
    expect(stepOutcome(step('restore', { restored: 2 }))).toBe('2 restored');
    expect(stepOutcome(step('restore'))).toBe('0 restored');
    expect(stepOutcome(step('start'))).toBeNull();
    expect(stepOutcome(step('condition'))).toBeNull();
    expect(stepOutcome(undefined)).toBeNull();
  });
});

describe('stepFailed and stepBlocked', () => {
  it('tells a failure from a refusal', () => {
    expect(stepFailed(step('guard', { failed: 'timeout' }))).toBe(true);
    expect(stepFailed(step('guard'))).toBe(false);
    expect(stepFailed(undefined)).toBe(false);
    expect(stepBlocked(step('block'))).toBe(true);
    expect(stepBlocked(step('guard', { blocked: true }))).toBe(true);
    expect(stepBlocked(step('guard', { flagged: true }))).toBe(false);
    expect(stepBlocked(undefined)).toBe(false);
  });
});

describe('a step that holds something for review', () => {
  const unsure = step('decision', { verdict: 'unsure', probability: 0.5 }, 'unsure');
  const yes = step('decision', { verdict: 'yes', probability: 0.9 }, 'yes');
  const block = step('block', {}, null);

  it('reads what a Decision step answered', () => {
    expect(stepOutcome(yes)).toBe('Yes · 90%');
    expect(stepOutcome(unsure)).toBe('Unsure · 50%');
  });

  it('is a Decision step after the model that could not tell', () => {
    const held = step('decision', { verdict: 'unsure', review: true }, null);
    expect(stepHeld(held)).toBe(true);
    expect(stepWarned(held)).toBe(true);
    expect(stepBlocked(held)).toBe(false);
    const blocked = step('decision', { verdict: 'yes', blocked: true }, null);
    expect(stepHeld(blocked)).toBe(false);
    expect(stepBlocked(blocked)).toBe(true);
  });

  it('is a Block step reached through the unsure branch of a decision', () => {
    expect(stepHeld(block, [unsure, block])).toBe(true);
    expect(stepBlocked(block, [unsure, block])).toBe(false);
    expect(stepWarned(block, [unsure, block])).toBe(true);
    expect(stepOutcome(block, [unsure, block])).toBe('held for review');
  });

  it('is not a Block step reached any other way', () => {
    expect(stepHeld(block, [yes, block])).toBe(false);
    expect(stepBlocked(block, [yes, block])).toBe(true);
    expect(stepOutcome(block, [yes, block])).toBe('blocked');
    expect(stepHeld(block, [step('classifier', {}, 'unsure'), block])).toBe(false);
    expect(stepHeld(block, [block])).toBe(false);
    expect(stepHeld(block)).toBe(false);
    expect(stepHeld(undefined, [unsure])).toBe(false);
    expect(stepWarned(step('guard', { failed: 'timeout' }))).toBe(true);
    expect(stepWarned(yes)).toBe(false);
  });
});

describe('runModelLabel and runSummary', () => {
  const route = { provider: 'openai', authType: 'api_key' as const, model: 'gpt-x' };

  it('names the model a run ended on', () => {
    expect(runModelLabel(run(), [])).toBe("Key's routing");
    expect(runModelLabel(run({ route }), [])).toBe('gpt-x');
    const steps = [{ ...step('inference'), label: 'Private model' }];
    expect(runSummary(run({ route, steps }), [])).toBe('Private model · gpt-x');
    expect(runSummary(run(), [])).toBe("Model · Key's routing");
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

  it('gives the reason of a run that broke', () => {
    const broken = run({ outcome: 'error', error: 'No model reached' });
    expect(runModelLabel(broken, [])).toBe('No model reached');
    expect(runSummary(broken, [])).toBe('No model reached');
  });
});

describe('stepsCost', () => {
  const cost = (calls: number, costUsd: number | null) =>
    stepsCost(run({ usage: { calls, inputTokens: 0, outputTokens: 0, costUsd } }));

  it('shows small and larger amounts, and the calls when the price is unknown', () => {
    expect(cost(0, 0)).toBeNull();
    expect(cost(1, 0.00012)).toBe('$0.00012');
    expect(cost(1, 0.25)).toBe('$0.25');
    expect(cost(1, null)).toBe('1 call');
    expect(cost(2, null)).toBe('2 calls');
  });
});
