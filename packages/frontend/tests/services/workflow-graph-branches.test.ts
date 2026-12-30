import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WORKFLOW_MAX_NODES,
  WORKFLOW_VERSION,
  createBlockNode,
  createConditionNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createMaskingWorkflow,
  createPrivacyWorkflow,
  createRestoreNode,
  parseWorkflowDefinition,
  startNode,
  workflow,
  type WorkflowDefinition,
  type WorkflowNode,
} from 'manifest-shared';
import {
  ANSWER_GUARD_LABEL,
  NEW_BLOCK_LABEL,
  NEW_GUARD_LABEL,
  addableTypes,
  atStepLimit,
  canDisconnect,
  connectPort,
  connectableNodes,
  disconnectPort,
  followsUnsure,
  insertNode,
  isDefaultGuardLabel,
  isAnswerStep,
  newNodeId,
  pruneUnreachable,
  removeNode,
  sameDefinition,
  swapBranches,
  updateNode,
  type AddableNodeType,
} from '../../src/services/workflow-graph';

const node = (definition: WorkflowDefinition, id: string): WorkflowNode =>
  definition.nodes.find((n) => n.id === id)!;
const ids = (definition: WorkflowDefinition) => definition.nodes.map((n) => n.id);
const privacy = () => createPrivacyWorkflow({ standard: null, private: null });
/** An If step that refuses one branch and sends the other to the model. */
const gated = () =>
  workflow([
    startNode('gate'),
    { ...createConditionNode('gate'), outputs: { true: 'refuse', false: 'model' } },
    createBlockNode('refuse'),
    createInferenceNode('model', null),
  ]);
/** The default workflow with its model removed: the request leads nowhere. */
const open = () => removeNode(createDefaultWorkflow(), 'model');

afterEach(() => vi.restoreAllMocks());

describe('updateNode, swapBranches and the readers', () => {
  it('patches one step and never its id or type', () => {
    const definition = createMaskingWorkflow();
    const patch = { label: 'New', id: 'x', type: 'block' } as Partial<WorkflowNode>;
    const next = updateNode(definition, 'mask', patch);
    expect(node(next, 'mask')).toMatchObject({ id: 'mask', type: 'guard', label: 'New' });
    expect(node(next, 'model')).toBe(node(definition, 'model'));
    expect(node(definition, 'mask').label).toBe('Mask personal data');
  });

  it('swaps two branches, open ones included', () => {
    const swapped = swapBranches(gated(), 'gate');
    expect(node(swapped, 'gate').outputs).toEqual({ true: 'model', false: 'refuse' });
    const { definition, nodeId } = insertNode(
      createDefaultWorkflow(),
      { nodeId: 'request', port: 'next' },
      'condition',
    );
    const once = swapBranches(definition, nodeId);
    expect(node(once, nodeId).outputs).toEqual({ true: 'model', false: null });
    expect(sameDefinition(swapBranches(once, nodeId), definition)).toBe(true);
  });

  it('has nothing to swap on a step with one output, or a missing step', () => {
    const definition = createMaskingWorkflow();
    expect(swapBranches(definition, 'mask')).toBe(definition);
    expect(swapBranches(definition, 'missing')).toBe(definition);
  });

  it('compares two workflows', () => {
    expect(sameDefinition(privacy(), privacy())).toBe(true);
    expect(sameDefinition(privacy(), createDefaultWorkflow())).toBe(false);
  });
});

describe('default names', () => {
  it('gives a new guardrail and a new refusal a name that says nothing they do not do', () => {
    const at = { nodeId: 'request', port: 'next' };
    const block = insertNode(open(), at, 'block');
    expect(node(block.definition, block.nodeId).label).toBe(NEW_BLOCK_LABEL);
    expect(NEW_BLOCK_LABEL).toBe('Refuse');
    expect(NEW_GUARD_LABEL).toBe('New guardrail');
  });

  it('knows the names a Guardrail step was given by default', () => {
    for (const label of [
      '',
      NEW_GUARD_LABEL,
      ANSWER_GUARD_LABEL,
      'Guardrail',
      ' Mask personal data ',
    ]) {
      expect(isDefaultGuardLabel(label)).toBe(true);
    }
    expect(isDefaultGuardLabel('Card numbers')).toBe(false);
  });
});

describe('the step limit', () => {
  const full = () => {
    const definition = createDefaultWorkflow();
    while (definition.nodes.length < WORKFLOW_MAX_NODES) {
      definition.nodes.push(createBlockNode(`extra-${definition.nodes.length}`));
    }
    return definition;
  };

  it('offers no step and adds none once the workflow is full', () => {
    const at = { nodeId: 'request', port: 'next' };
    expect(atStepLimit(createDefaultWorkflow())).toBe(false);
    expect(atStepLimit(full())).toBe(true);
    expect(addableTypes(full(), at)).toEqual([]);
    const definition = full();
    expect(insertNode(definition, at, 'guard')).toEqual({ definition, nodeId: '' });
  });
});

describe('sending a branch to a step that exists, and cutting it', () => {
  const no = { nodeId: 'privacy-check', port: 'no' };

  it('lists the models and the Block steps a branch can go to, except its own target', () => {
    expect(connectableNodes(privacy(), no).map((n) => n.id)).toEqual(['private']);
    const yes = { nodeId: 'gate', port: 'true' };
    expect(connectableNodes(gated(), yes).map((n) => n.id)).toEqual(['model']);
    expect(connectableNodes(gated(), { nodeId: 'gate', port: 'false' }).map((n) => n.id)).toEqual([
      'refuse',
    ]);
  });

  it('offers nothing behind a model, or on a branch that does not exist', () => {
    const masking = createMaskingWorkflow();
    expect(connectableNodes(masking, { nodeId: 'model', port: 'next' })).toEqual([]);
    expect(connectableNodes(masking, { nodeId: 'restore', port: 'next' })).toEqual([]);
    expect(connectableNodes(masking, { nodeId: 'missing', port: 'next' })).toEqual([]);
    expect(connectableNodes(masking, { nodeId: 'mask', port: 'nope' })).toEqual([]);
    expect(canDisconnect(masking, { nodeId: 'model', port: 'next' })).toBe(false);
  });

  it('sends a branch to a Block step several branches share', () => {
    const next = connectPort(gated(), { nodeId: 'gate', port: 'false' }, 'refuse');
    expect(node(next, 'gate').outputs).toEqual({ true: 'refuse', false: 'refuse' });
    expect(ids(next)).toEqual(['request', 'gate', 'refuse']);
  });

  it('cuts a branch and drops what only it led to', () => {
    expect(canDisconnect(privacy(), no)).toBe(true);
    const next = disconnectPort(privacy(), no);
    expect(node(next, 'privacy-check').outputs.no).toBeNull();
    expect(ids(next)).not.toContain('standard');
    expect(canDisconnect(next, no)).toBe(false);
    expect(disconnectPort(next, no)).toBe(next);
  });

  it('tells a Block step the "unsure" branch of a Decision step leads to', () => {
    const definition = privacy();
    expect(followsUnsure(definition, 'private')).toBe(true);
    expect(followsUnsure(definition, 'standard')).toBe(false);
    expect(followsUnsure(gated(), 'refuse')).toBe(false);
  });
});
