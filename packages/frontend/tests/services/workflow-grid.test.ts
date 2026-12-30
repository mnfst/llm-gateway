import { describe, expect, it } from 'vitest';
import {
  createBlockNode,
  createConditionNode,
  createDecisionWorkflow,
  createDefaultWorkflow,
  createInferenceNode,
  createMaskingWorkflow,
  createPrivacyWorkflow,
  startNode,
  workflow,
  type WorkflowDefinition,
} from 'manifest-shared';
import {
  END_ID,
  addItemId,
  assignColumns,
  assignRows,
  childId,
  isOnAnswer,
  stepsOnAnswer,
  type NodeMap,
} from '../../src/services/workflow-grid';
import { insertNode, removeNode } from '../../src/services/workflow-graph';

const mapOf = (definition: WorkflowDefinition): NodeMap =>
  new Map(definition.nodes.map((n) => [n.id, n]));
const privacy = () => createPrivacyWorkflow({ standard: null, private: null });
/** An If step that refuses one branch and sends the other to the model. */
const gated = () =>
  workflow([
    startNode('gate'),
    { ...createConditionNode('gate'), outputs: { true: 'refuse', false: 'model' } },
    createBlockNode('refuse'),
    createInferenceNode('model', null),
  ]);
const gridOf = (definition: WorkflowDefinition) => {
  const nodes = mapOf(definition);
  const grid = assignColumns(definition, nodes);
  assignRows(definition, nodes, grid);
  return grid;
};
/** The masking workflow with a guardrail between the model and Restore. */
const withAnswerGuard = () =>
  insertNode(createMaskingWorkflow(), { nodeId: 'model', port: 'next' }, 'guard');

describe('isOnAnswer and stepsOnAnswer', () => {
  it('lists the steps behind a model, in order', () => {
    const { definition, nodeId } = withAnswerGuard();
    const nodes = mapOf(definition);
    expect(stepsOnAnswer(nodes, nodes.get('model')!).map((n) => n.id)).toEqual([nodeId, 'restore']);
    expect(isOnAnswer(nodes, nodes.get(nodeId)!)).toBe(true);
    expect(isOnAnswer(nodes, nodes.get('restore')!)).toBe(true);
    expect(isOnAnswer(nodes, nodes.get('mask')!)).toBe(false);
    expect(isOnAnswer(nodes, nodes.get('model')!)).toBe(false);
  });

  it('stops on a loop and on the next model', () => {
    const looping = createMaskingWorkflow();
    const nodes = mapOf(looping);
    nodes.get('restore')!.outputs.next = 'restore';
    expect(stepsOnAnswer(nodes, nodes.get('model')!).map((n) => n.id)).toEqual(['restore']);
    nodes.get('restore')!.outputs.next = 'model';
    expect(stepsOnAnswer(nodes, nodes.get('model')!).map((n) => n.id)).toEqual(['restore']);
  });
});

describe('childId', () => {
  it('leads to the connected step', () => {
    const nodes = mapOf(createMaskingWorkflow());
    expect(childId(nodes, nodes.get('request')!, 'next')).toBe('mask');
  });

  it('leads to the response behind a model, Restore or a guardrail on the answer', () => {
    const fresh = mapOf(createDefaultWorkflow());
    expect(childId(fresh, fresh.get('model')!, 'next')).toBe(END_ID);
    const { definition, nodeId } = withAnswerGuard();
    const nodes = mapOf(removeNode(definition, 'restore'));
    expect(childId(nodes, nodes.get(nodeId)!, 'next')).toBe(END_ID);
    const masking = mapOf(createMaskingWorkflow());
    expect(childId(masking, masking.get('restore')!, 'next')).toBe(END_ID);
  });

  it('leads to a placeholder on an open or broken branch before the model', () => {
    const nodes = mapOf(removeNode(createMaskingWorkflow(), 'model'));
    const mask = nodes.get('mask')!;
    expect(childId(nodes, mask, 'next')).toBe('add:mask:next');
    mask.outputs.next = 'gone';
    expect(childId(nodes, mask, 'next')).toBe(addItemId({ nodeId: 'mask', port: 'next' }));
  });
});

describe('assignColumns', () => {
  it('follows the order of execution, with the answer steps right of the model', () => {
    const { definition, nodeId } = withAnswerGuard();
    const grid = gridOf(definition);
    expect(Object.fromEntries(grid.column)).toEqual({
      request: 0,
      mask: 1,
      model: 2,
      [nodeId]: 3,
      restore: 4,
    });
    expect(grid).toMatchObject({ modelColumn: 2, lastColumn: 4 });
  });

  it('puts every model in the same column, whatever the length of its branch', () => {
    const grid = gridOf(privacy());
    expect(grid.column.get('private')).toBe(3);
    expect(grid.column.get('standard')).toBe(3);
    expect(grid).toMatchObject({ modelColumn: 3, lastColumn: 3 });
  });

  it('gives an open branch its own column, and ignores a model nothing leads to', () => {
    const definition = createDefaultWorkflow();
    definition.nodes[0]!.outputs.next = null;
    const grid = gridOf(definition);
    expect(grid.column.get('add:request:next')).toBe(1);
    expect(grid.column.has('model')).toBe(false);
  });

  it('ends on a workflow that loops', () => {
    const definition = createMaskingWorkflow();
    definition.nodes.find((n) => n.id === 'mask')!.outputs.next = 'request';
    const grid = gridOf(definition);
    expect([...grid.column.keys()].sort()).toEqual(['mask', 'request']);
    expect(grid.rows).toBe(1);
  });
});

describe('assignRows', () => {
  it('keeps a straight workflow on one row', () => {
    const grid = gridOf(createMaskingWorkflow());
    expect(new Set(grid.row.values())).toEqual(new Set([0]));
    expect(grid.rows).toBe(1);
  });

  it('puts the first branch on top and centres a step on its branches', () => {
    const grid = gridOf(gated());
    expect(grid.row.get('refuse')).toBe(0);
    expect(grid.row.get('model')).toBe(1);
    expect(grid.row.get('gate')).toBe(0.5);
    expect(grid.row.get('request')).toBe(0.5);
    expect(grid.rows).toBe(2);
  });

  it('gives one row to each branch of a decision, and centres the step on them', () => {
    const grid = gridOf(createDecisionWorkflow());
    expect(grid.row.get('blocked')).toBe(0);
    expect(grid.row.get('review')).toBe(1);
    expect(grid.row.get('model')).toBe(2);
    expect(grid.row.get('risk')).toBe(1);
    expect(grid.rows).toBe(3);
  });

  it('keeps the rows a tall step needs when its branches share one', () => {
    const definition = gated();
    definition.nodes.find((n) => n.id === 'gate')!.outputs = { true: 'model', false: 'model' };
    const nodes = mapOf(definition);
    const tall = assignColumns(definition, nodes);
    assignRows(definition, nodes, tall, (node) => (node.id === 'gate' ? 3 : 1));
    expect(tall.rows).toBe(3);
    expect(tall.row.get('model')).toBe(0);
    expect(tall.row.get('gate')).toBe(1);
    // Without it, the step takes the one row of the model.
    expect(gridOf(definition).rows).toBe(1);
  });

  it('places a model two branches share once', () => {
    const grid = gridOf(privacy());
    expect(grid.row.get('private')).toBe(0);
    expect(grid.row.get('standard')).toBe(1);
    expect(grid.rows).toBe(2);
  });
});
