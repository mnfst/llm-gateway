import { describe, expect, it } from 'vitest';
import {
  createConditionNode,
  createConditionRule,
  startNode,
  workflow,
  type WorkflowTraceDetail,
  type WorkflowTraceStep,
} from 'manifest-shared';
import {
  stepBlocked,
  stepFailed,
  stepHeld,
  stepOutcome,
  stepWarned,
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
    ['redacted', { flagged: true, found: 1, action: 'redact' }, '1 redacted'],
    ['found', { flagged: true, found: 2, action: 'other' }, '2 found'],
    ['no count', { flagged: true, action: 'mask' }, '0 masked'],
    ['failed, stopped', { failed: 'http_401', blocked: true }, 'key refused → blocked'],
    ['failed, let through', { failed: 'timeout' }, 'no answer in time → let through'],
    [
      'a file it did not read',
      { flagged: false, files: 1 },
      'nothing flagged · 1 file or image not read',
    ],
    [
      'several files it did not read',
      { flagged: true, found: 2, action: 'mask', files: 3 },
      '2 masked · 3 files or images not read',
    ],
    ['stopped for a file', { files: 2, blocked: true }, 'Stopped: carries a file or an image'],
    [
      'failed on a request with a file',
      { failed: 'timeout', blocked: true, files: 1 },
      'no answer in time → blocked · 1 file or image not read',
    ],
    ['a count of files that is no count', { flagged: false, files: 0 }, 'nothing flagged'],
  ])('%s', (_name, detail, text) => {
    expect(stepOutcome(step('guard', { guardrail: 'presidio', ...detail }))).toBe(text);
  });
});

describe('stepOutcome of a Guardrail step that called no guardrail', () => {
  it.each<[string, WorkflowTraceDetail, string]>([
    [
      'a step that had no guardrail',
      { failed: 'no_guardrail', blocked: true },
      'not checked → blocked',
    ],
    ['a step that broke', { failed: 'error', blocked: true }, 'not checked → blocked'],
    ['a step that left no trace', {}, 'not checked'],
    // Runs kept from a version where the gateway had patterns of its own.
    ['an older run that masked', { found: 3, action: 'mask' }, 'not checked'],
    [
      'an older run that blocked',
      { found: 1, action: 'block', blocked: true },
      'not checked → blocked',
    ],
  ])('%s reads as not checked', (_name, detail, text) => {
    expect(stepOutcome(step('guard', detail))).toBe(text);
  });

  it('never claims that such a step found or masked anything', () => {
    for (const detail of [
      { found: 2, action: 'mask' },
      { found: 0 },
      { found: 2, failed: 'timeout' },
    ]) {
      expect(stepOutcome(step('guard', detail))).not.toMatch(/found|masked|removed|AI/);
    }
  });
});

describe('stepOutcome of the other steps', () => {
  it('tells the branch taken by a kind of step it does not have', () => {
    // A run kept from a version that had another kind of step.
    const unknown = (output: string | null) =>
      step('classifier' as string as WorkflowTraceStep['type'], { score: 0.93 }, output);
    expect(stepOutcome(unknown('yes'))).toBe('yes');
    expect(stepOutcome(unknown(null))).toBeNull();
  });

  it('tells a refusal and the restored values, and nothing for the rest', () => {
    expect(stepOutcome(step('block'))).toBe('blocked');
    expect(stepOutcome(step('restore', { restored: 2 }))).toBe('2 restored');
    expect(stepOutcome(step('restore'))).toBe('0 restored');
    expect(stepOutcome(step('start'))).toBeNull();
    expect(stepOutcome(step('inference'))).toBeNull();
    expect(stepOutcome(undefined)).toBeNull();
  });

  it('names the branch an If step took, as the canvas names it today', () => {
    const gate = {
      ...createConditionNode('n'),
      rules: [{ ...createConditionRule('b1', 'Premium plan'), key: 'x-plan' }],
    };
    const names = { definition: workflow([startNode('n'), gate]), routes: [] };
    const taken = step('condition', { matched: true, branch: 'b1' }, 'b1');
    expect(stepOutcome(taken, [taken], names)).toBe('Premium plan');
    expect(stepOutcome(step('condition', { branch: 'else' }, 'else'), [], names)).toBe('Otherwise');
    // Without the steps of the key, the id of the branch is all there is.
    expect(stepOutcome(taken)).toBe('b1');
    expect(stepOutcome(step('condition', {}, null))).toBeNull();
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
    expect(stepHeld(block, [step('condition', {}, 'unsure'), block])).toBe(false);
    expect(stepHeld(block, [block])).toBe(false);
    expect(stepHeld(block)).toBe(false);
    expect(stepHeld(undefined, [unsure])).toBe(false);
    expect(stepWarned(step('guard', { failed: 'timeout' }))).toBe(true);
    expect(stepWarned(yes)).toBe(false);
  });
});
