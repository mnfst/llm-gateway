import { describe, expect, it } from 'vitest';
import {
  createDecisionNode,
  createDecisionWorkflow,
  createDefaultWorkflow,
  createGuardNode,
  createMaskingWorkflow,
  type WorkflowDefinition,
  type WorkflowNode,
} from 'manifest-shared';
import {
  insertNode,
  isAnswerStep,
  removeNode,
  updateNode,
} from '../../src/services/workflow-graph';

const node = (definition: WorkflowDefinition, id: string): WorkflowNode =>
  definition.nodes.find((n) => n.id === id)!;
const ids = (definition: WorkflowDefinition) => definition.nodes.map((n) => n.id);

describe('a Decision step in the graph', () => {
  it('sets a decision up for the side it is added on', () => {
    const before = insertNode(
      createDefaultWorkflow(),
      { nodeId: 'request', port: 'next' },
      'decision',
    );
    expect(node(before.definition, before.nodeId)).toMatchObject({
      place: 'request',
      kind: 'predicate',
      outputs: { yes: null, unsure: null, no: 'model' },
    });
    const after = insertNode(
      createMaskingWorkflow(),
      { nodeId: 'model', port: 'next' },
      'decision',
    );
    expect(node(after.definition, after.nodeId)).toMatchObject({
      place: 'response',
      outputs: { next: 'restore' },
    });
    expect(node(after.definition, after.nodeId).type).toBe('decision');
    expect(isAnswerStep(after.definition, after.nodeId)).toBe(true);
  });

  it('keeps the "no" branch of a removed yes or no decision', () => {
    const next = removeNode(createDecisionWorkflow(), 'risk');
    expect(ids(next)).toEqual(['request', 'model']);
    expect(node(next, 'request').outputs.next).toBe('model');
  });

  it('keeps the first option of a removed choice, and "unsure" when it has none', () => {
    const choice = (choices: string[], outputs: Record<string, string | null>) => {
      const decision = {
        ...createDecisionNode('pick'),
        kind: 'choice' as const,
        choices: choices.map((value) => ({ value, description: '' })),
        outputs,
      };
      const definition = createDecisionWorkflow();
      definition.nodes = definition.nodes.map((n) => (n.id === 'risk' ? decision : n));
      node(definition, 'request').outputs.next = 'pick';
      return removeNode(definition, 'pick');
    };
    const first = choice(['billing', 'other'], {
      billing: 'model',
      other: 'blocked',
      unsure: 'review',
    });
    expect(ids(first)).toEqual(['request', 'model']);
    const none = choice([], { unsure: 'review' });
    expect(ids(none)).toEqual(['request', 'review']);
  });

  it('drops the steps a change of branches leaves behind', () => {
    const definition = createDecisionWorkflow();
    const next = updateNode(definition, 'risk', { outputs: { unsure: 'review' } });
    expect(ids(next)).toEqual(['request', 'risk', 'review']);
    // A change that leaves the branches alone drops nothing.
    const orphaned = { ...definition, nodes: [...definition.nodes, createGuardNode('orphan')] };
    expect(ids(updateNode(orphaned, 'risk', { label: 'New' }))).toContain('orphan');
  });
});
