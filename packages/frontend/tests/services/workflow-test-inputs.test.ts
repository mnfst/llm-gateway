import { describe, expect, it } from 'vitest';
import {
  createConditionNode,
  createDefaultWorkflow,
  type WorkflowConditionNode,
  type WorkflowDefinition,
} from 'manifest-shared';
import {
  hasTagConditions,
  testableHeaders,
  testableMarks,
} from '../../src/services/workflow-test-inputs';

const condition = (id: string, over: Partial<WorkflowConditionNode>): WorkflowConditionNode => ({
  ...createConditionNode(id),
  ...over,
});
const flow = (...nodes: WorkflowConditionNode[]): WorkflowDefinition => {
  const base = createDefaultWorkflow();
  return { ...base, nodes: [...base.nodes, ...nodes] };
};

describe('testableMarks', () => {
  it('lists each metadata value an If step looks for, once', () => {
    const definition = flow(
      condition('a', { key: 'private', value: 'true' }),
      condition('b', { key: 'private', value: 'true' }),
      condition('c', { key: 'plan', operator: 'exists', value: '' }),
      condition('d', { key: 'tier', operator: 'contains', value: '' }),
      condition('e', { key: '', value: 'x' }),
      condition('f', { source: 'header', key: 'x-team', value: 'legal' }),
    );
    expect(testableMarks(definition)).toEqual([
      { key: 'private', value: 'true' },
      { key: 'plan', value: 'true' },
    ]);
    expect(testableMarks(createDefaultWorkflow())).toEqual([]);
  });
});

describe('testableHeaders', () => {
  it('lists each header an If step reads, once, with a value that passes', () => {
    const definition = flow(
      condition('a', { source: 'header', key: 'x-team', value: 'legal' }),
      condition('b', { source: 'header', key: 'x-team', value: 'sales' }),
      condition('c', { source: 'header', key: 'x-debug', operator: 'exists', value: '' }),
      condition('d', { source: 'header', key: '', value: 'x' }),
    );
    expect(testableHeaders(definition)).toEqual([
      { name: 'x-team', example: 'legal' },
      { name: 'x-debug', example: 'true' },
    ]);
  });
});

describe('hasTagConditions', () => {
  it('is true once an If step reads a tag of the key', () => {
    expect(hasTagConditions(flow(condition('a', { key: 'private', value: 'true' })))).toBe(false);
    expect(hasTagConditions(flow(condition('a', { source: 'tag', key: 'team', value: 'x' })))).toBe(
      true,
    );
    expect(hasTagConditions(flow(condition('a', { source: 'tag', key: '', value: 'x' })))).toBe(
      false,
    );
  });
});
