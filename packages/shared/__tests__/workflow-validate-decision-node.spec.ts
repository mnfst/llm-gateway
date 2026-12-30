import { WORKFLOW_DECISION_LIMITS } from '../src/workflow-decision';
import { parseWorkflowDefinition } from '../src/workflow-validate';

type Raw = Record<string, unknown>;

const start = { id: 'request', type: 'start', outputs: { next: 'n' } };
const model = { id: 'm', type: 'inference' };
const block = { id: 'b', type: 'block', message: 'No.' };
const decision = { id: 'n', type: 'decision', kind: 'predicate' };
const wrap = (...nodes: Raw[]) => ({ version: 1, start: 'request', nodes: [start, ...nodes] });
const parsed = (...nodes: Raw[]) => {
  const result = parseWorkflowDefinition(wrap(...nodes));
  if (!result.ok) throw new Error(result.error);
  return result.definition.nodes;
};
const errorOf = (...nodes: Raw[]): string => {
  const result = parseWorkflowDefinition(wrap(...nodes));
  if (result.ok) throw new Error('expected a parse error');
  return result.error;
};

describe('parseWorkflowDefinition: decision step', () => {
  it('reads a step saved with its type only, with the defaults and its three branches', () => {
    const limits = WORKFLOW_DECISION_LIMITS;
    expect(parsed(decision)[1]).toEqual({
      id: 'n',
      type: 'decision',
      label: '',
      decision: null,
      place: 'request',
      reads: 'latest',
      kind: 'predicate',
      instructions: '',
      yesAt: limits.yesAtDefault,
      noBelow: limits.noBelowDefault,
      choices: [],
      minConfidence: limits.minConfidenceDefault,
      message: '',
      reviewMessage: '',
      outputs: { yes: null, unsure: null, no: null },
    });
  });

  it('reads what the question is asked about: the whole conversation, or what is new', () => {
    expect(parsed({ ...decision, reads: 'conversation' })[1]).toMatchObject({
      reads: 'conversation',
    });
    expect(parsed({ ...decision, reads: 'latest' })[1]).toMatchObject({ reads: 'latest' });
  });

  it.each(['all', '', null, 3])('refuses to read %p of the request', (reads) => {
    expect(errorOf({ ...decision, reads })).toBe(
      'Step "n" scope must be one of: conversation, latest',
    );
  });

  it('keeps only what a decision step has', () => {
    const node = { ...decision, label: ' Risky? ', detectors: ['email'], action: 'mask', extra: 1 };
    const [, read] = parsed(node);
    expect(read).toMatchObject({ label: 'Risky?', type: 'decision' });
    expect(read).not.toHaveProperty('detectors');
    expect(read).not.toHaveProperty('action');
    expect(read).not.toHaveProperty('extra');
  });

  it('follows each branch of a yes/no question to its step', () => {
    const outputs = { yes: 'b', unsure: 'b', no: 'm' };
    const nodes = parsed({ ...decision, outputs }, block, model);
    expect(nodes.map((node) => node.id)).toEqual(['request', 'n', 'b', 'm']);
    expect(nodes[1].outputs).toEqual(outputs);
  });

  it('gives a choice the branches of its options, and follows them', () => {
    const choices = [{ value: 'Billing' }, { value: 'support', description: 'Product help' }];
    const outputs = { billing: 'b', support: 'm', unsure: 'm', yes: 'gone' };
    const node = { ...decision, kind: 'choice', choices, outputs };
    const nodes = parsed(node, block, model, { id: 'orphan', type: 'block' });
    expect(nodes.map((entry) => entry.id)).toEqual(['request', 'n', 'b', 'm']);
    expect(nodes[1]).toMatchObject({
      kind: 'choice',
      choices: [
        { value: 'billing', description: '' },
        { value: 'support', description: 'Product help' },
      ],
      outputs: { billing: 'b', support: 'm', unsure: 'm' },
    });
    expect(Object.keys(nodes[1].outputs)).toEqual(['billing', 'support', 'unsure']);
  });

  it('drops the branch of an option that was removed, and the steps only it led to', () => {
    const outputs = { billing: 'b', sales: 'old', unsure: 'm' };
    const node = { ...decision, kind: 'choice', choices: [{ value: 'billing' }], outputs };
    const nodes = parsed(node, block, model, { id: 'old', type: 'block' });
    expect(nodes.map((entry) => entry.id)).toEqual(['request', 'n', 'b', 'm']);
    expect(nodes[1].outputs).toEqual({ billing: 'b', unsure: 'm' });
  });

  it('gives a step placed on the answer a single way on', () => {
    const after = { ...decision, place: 'response', outputs: { next: 'r', yes: 'gone' } };
    const nodes = parsed(
      { ...model, id: 'n', outputs: { next: 'd' } },
      { ...after, id: 'd' },
      { id: 'r', type: 'restore' },
    );
    expect(nodes.map((node) => node.id)).toEqual(['request', 'n', 'd', 'r']);
    expect(nodes[2].outputs).toEqual({ next: 'r' });
  });

  it('refuses a branch that points to a missing step, or back on its own path', () => {
    expect(errorOf({ ...decision, outputs: { unsure: 'gone' } })).toBe(
      'n: branch "unsure" points to a missing step',
    );
    const node = { ...decision, kind: 'choice', choices: [{ value: 'billing' }] };
    expect(errorOf({ ...node, label: 'Topic', outputs: { billing: 'gone' } })).toBe(
      'Topic: branch "billing" points to a missing step',
    );
    expect(errorOf({ ...node, outputs: { billing: 'n' } })).toBe(
      'A workflow cannot loop back on itself',
    );
  });

  it('names the step by its label in an error, or by its id without one', () => {
    expect(errorOf({ id: 'n', type: 'decision' })).toBe(
      'Step "n" question type must be one of: predicate, choice',
    );
    expect(errorOf({ ...decision, label: 'Risky?', decision: 'jev' })).toBe(
      'Risky? decision model must be an object',
    );
    expect(errorOf({ ...decision, label: 'Risky?', choices: [{ value: 'unsure' }] })).toBe(
      'Risky?: "unsure" is not a valid option name (a-z, 0-9, "-" and "_")',
    );
  });
});
