import { describe, expect, it } from 'vitest';
import {
  WORKFLOW_DECISION_LIMITS,
  createDecisionNode,
  createDecisionWorkflow,
  parseWorkflowDefinition,
  type WorkflowDecisionNode,
} from 'manifest-shared';
import {
  canAddChoice,
  choiceNameProblem,
  decisionModelOverride,
  decisionOutputs,
  clampTimeout,
  fromPercent,
  nextChoiceName,
  normalizeChoiceName,
  toPercent,
  withChoices,
  withKind,
  withNoBelow,
  withYesAt,
} from '../../src/services/workflow-decision';

const options = (...values: string[]) => values.map((value) => ({ value, description: '' }));
const decision = (over: Partial<WorkflowDecisionNode> = {}): WorkflowDecisionNode => ({
  ...createDecisionNode('d'),
  ...over,
});
const wired = decision({ outputs: { yes: 'block', unsure: 'review', no: 'model' } });

describe('decisionOutputs', () => {
  it('keeps the branches that still exist and opens the new ones', () => {
    const next = { ...wired, kind: 'choice' as const, choices: options('billing', 'no') };
    expect(decisionOutputs(wired, next)).toEqual({ billing: null, no: 'model', unsure: 'review' });
  });

  it('keeps what the server keeps when it reads the step again', () => {
    const template = createDecisionWorkflow();
    const risk = template.nodes.find((node) => node.type === 'decision') as WorkflowDecisionNode;
    const next = { ...risk, kind: 'choice' as const, choices: options('yes', 'other') };
    const parsed = parseWorkflowDefinition({
      ...template,
      nodes: template.nodes.map((node) => (node === risk ? next : node)),
    });
    const read = parsed.ok ? parsed.definition.nodes.find((node) => node.id === risk.id) : null;
    expect(decisionOutputs(risk, next)).toEqual({ yes: 'blocked', other: null, unsure: 'review' });
    expect(read?.outputs).toEqual(decisionOutputs(risk, next));
  });

  it('carries the connection of an option that changes name', () => {
    const node = decision({
      kind: 'choice',
      choices: options('billing', 'other'),
      outputs: { billing: 'a', other: 'b', unsure: null },
    });
    const next = { ...node, choices: options('invoices', 'other') };
    expect(decisionOutputs(node, next, { from: 'billing', to: 'invoices' })).toEqual({
      invoices: 'a',
      other: 'b',
      unsure: null,
    });
  });

  it('never reads a branch off the prototype of the outputs', () => {
    const next = { ...wired, kind: 'choice' as const, choices: options('constructor') };
    expect(decisionOutputs(wired, next)).toEqual({ constructor: null, unsure: 'review' });
  });

  it('has one way on after the model', () => {
    const node = decision({ place: 'response', outputs: { next: 'restore' } });
    expect(decisionOutputs(node, node)).toEqual({ next: 'restore' });
  });
});

describe('withKind and withChoices', () => {
  it('changes the kind and the branches together', () => {
    // Two options named after the branches the step had: nothing they led to is lost.
    expect(withKind(wired, 'choice')).toEqual({
      kind: 'choice',
      choices: options('yes', 'no'),
      outputs: { yes: 'block', no: 'model', unsure: 'review' },
    });
    const listed = decision({ choices: options('billing'), outputs: wired.outputs });
    expect(withKind(listed, 'choice')).toEqual({
      kind: 'choice',
      outputs: { billing: null, unsure: 'review' },
    });
    const choice = decision({
      kind: 'choice',
      choices: options('a'),
      outputs: { a: 'x', unsure: 'y' },
    });
    expect(withKind(choice, 'predicate')).toEqual({
      kind: 'predicate',
      outputs: { yes: null, unsure: 'y', no: null },
    });
  });

  it('adds, renames and removes options', () => {
    const node = decision({
      kind: 'choice',
      choices: options('a'),
      outputs: { a: 'x', unsure: 'y' },
    });
    expect(withChoices(node, options('a', 'b'))).toEqual({
      choices: options('a', 'b'),
      outputs: { a: 'x', b: null, unsure: 'y' },
    });
    expect(withChoices(node, options('c'), { from: 'a', to: 'c' }).outputs).toEqual({
      c: 'x',
      unsure: 'y',
    });
    expect(withChoices(node, []).outputs).toEqual({ unsure: 'y' });
  });
});

describe('names of options', () => {
  it('lower-cases what is typed and joins words with a dash', () => {
    expect(normalizeChoiceName('  Technical Support')).toBe('technical-support');
    expect(normalizeChoiceName('billing ')).toBe('billing-');
    expect(normalizeChoiceName('a_b-1')).toBe('a_b-1');
  });

  it('says why a name cannot be kept', () => {
    const choices = options('billing', 'other');
    expect(choiceNameProblem('sales', choices, 1)).toBeNull();
    expect(choiceNameProblem('other', choices, 1)).toBeNull();
    expect(choiceNameProblem('', choices, 1)).toContain('Give this option a name');
    expect(choiceNameProblem('unsure', choices, 1)).toContain('"unsure"');
    expect(choiceNameProblem('-sales', choices, 1)).toContain('lower-case letters');
    expect(choiceNameProblem('a'.repeat(33), choices, 1)).toContain('32 at most');
    expect(choiceNameProblem('billing', choices, 1)).toBe('Another option has this name.');
  });

  it('finds a free name for a new option, up to the limit', () => {
    expect(nextChoiceName([])).toBe('option-1');
    expect(nextChoiceName(options('billing'))).toBe('option-2');
    expect(nextChoiceName(options('option-2', 'option-3'))).toBe('option-4');
    expect(canAddChoice(options('a'))).toBe(true);
    const full = options(
      ...Array.from({ length: WORKFLOW_DECISION_LIMITS.choices }, (_, i) => `o${i}`),
    );
    expect(canAddChoice(full)).toBe(false);
  });
});

describe('thresholds', () => {
  it('reads a probability as a percentage and back, inside its bounds', () => {
    expect(toPercent(0.805)).toBe(81);
    expect(toPercent(-1)).toBe(0);
    expect(toPercent(2)).toBe(100);
    expect(fromPercent(30)).toBe(0.3);
    expect(fromPercent(140)).toBe(1);
    expect(fromPercent(-5)).toBe(0);
  });

  it('never lets "no" start above "yes"', () => {
    const node = decision({ yesAt: 0.8, noBelow: 0.3 });
    expect(withYesAt(node, 90)).toEqual({ yesAt: 0.9, noBelow: 0.3 });
    expect(withYesAt(node, 20)).toEqual({ yesAt: 0.2, noBelow: 0.2 });
    expect(withNoBelow(node, 50)).toEqual({ noBelow: 0.5 });
    expect(withNoBelow(node, 95)).toEqual({ noBelow: 0.8 });
  });
});

describe('model and time limit', () => {
  it('names a model only when it is not the one of the connection', () => {
    expect(decisionModelOverride('', 'jev')).toBeNull();
    expect(decisionModelOverride('  ', 'jev')).toBeNull();
    expect(decisionModelOverride(' jev ', 'jev')).toBeNull();
    expect(decisionModelOverride(' other ', 'jev')).toBe('other');
    expect(decisionModelOverride('m'.repeat(200), '')).toHaveLength(WORKFLOW_DECISION_LIMITS.model);
  });

  it('keeps a time limit inside what a step accepts', () => {
    const { timeoutMin: min, timeoutMax: max } = WORKFLOW_DECISION_LIMITS;
    expect(clampTimeout(2500.4, min, max)).toBe(2500);
    expect(clampTimeout(1, min, max)).toBe(min);
    expect(clampTimeout(1e9, min, max)).toBe(max);
    expect(clampTimeout(0, min, max)).toBeNull();
    expect(clampTimeout(Number.NaN, min, max)).toBeNull();
  });
});
