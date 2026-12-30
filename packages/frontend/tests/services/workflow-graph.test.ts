import { afterEach, describe, expect, it, vi } from 'vitest';
import {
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
  addableTypes,
  connectPort,
  connectableNodes,
  insertNode,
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

describe('newNodeId', () => {
  it('draws again when the id is already taken', () => {
    const definition = createDefaultWorkflow();
    definition.nodes.push(createBlockNode('ni'));
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.5).mockReturnValueOnce(0.25);
    expect(newNodeId(definition)).toBe('n9');
  });
});

describe('isAnswerStep', () => {
  it('is true only for the steps chained behind a model', () => {
    const definition = createMaskingWorkflow();
    expect(isAnswerStep(definition, 'restore')).toBe(true);
    expect(isAnswerStep(definition, 'mask')).toBe(false);
    expect(isAnswerStep(definition, 'request')).toBe(false);
    expect(isAnswerStep(definition, 'model')).toBe(false);
    expect(isAnswerStep(definition, 'missing')).toBe(false);
  });

  it('finds a step at the end of the chain of the second model', () => {
    let definition = privacy();
    const first = insertNode(definition, { nodeId: 'standard', port: 'next' }, 'guard');
    definition = first.definition;
    const second = insertNode(definition, { nodeId: first.nodeId, port: 'next' }, 'restore');
    expect(isAnswerStep(second.definition, second.nodeId)).toBe(true);
    expect(isAnswerStep(second.definition, 'privacy-check')).toBe(false);
  });

  it('does not hang on a chain that loops', () => {
    const definition = createMaskingWorkflow();
    node(definition, 'restore').outputs.next = 'restore';
    expect(isAnswerStep(definition, 'restore')).toBe(true);
    expect(isAnswerStep(definition, 'mask')).toBe(false);
  });
});

describe('addableTypes', () => {
  it('offers the checks on a branch that already leads to a step', () => {
    expect(addableTypes(createDefaultWorkflow(), { nodeId: 'request', port: 'next' })).toEqual([
      'guard',
      'decision',
      'condition',
    ]);
  });

  it('adds the steps that end a path on an open branch', () => {
    const expected = ['guard', 'decision', 'condition', 'inference', 'block'];
    const definition = open();
    expect(addableTypes(definition, { nodeId: 'request', port: 'next' })).toEqual(expected);
    // A branch that points at a step that is gone is open too.
    node(definition, 'request').outputs.next = 'gone';
    expect(addableTypes(definition, { nodeId: 'request', port: 'next' })).toEqual(expected);
  });

  it('offers a guardrail, a decision and Restore behind a model, and Restore only once', () => {
    const at = { nodeId: 'model', port: 'next' };
    expect(addableTypes(createDefaultWorkflow(), at)).toEqual(['guard', 'decision', 'restore']);
    const masking = createMaskingWorkflow();
    expect(addableTypes(masking, at)).toEqual(['guard', 'decision']);
    expect(addableTypes(masking, { nodeId: 'restore', port: 'next' })).toEqual([
      'guard',
      'decision',
    ]);
  });

  it('counts the Restore step per model', () => {
    const { definition } = insertNode(privacy(), { nodeId: 'private', port: 'next' }, 'restore');
    expect(addableTypes(definition, { nodeId: 'private', port: 'next' })).toEqual([
      'guard',
      'decision',
    ]);
    expect(addableTypes(definition, { nodeId: 'standard', port: 'next' })).toEqual([
      'guard',
      'decision',
      'restore',
    ]);
  });

  it('offers nothing on a step or an output that does not exist', () => {
    const definition = createDefaultWorkflow();
    expect(addableTypes(definition, { nodeId: 'missing', port: 'next' })).toEqual([]);
    expect(addableTypes(definition, { nodeId: 'request', port: 'yes' })).toEqual([]);
  });
});

describe('insertNode', () => {
  const at = { nodeId: 'request', port: 'next' };

  it.each<[AddableNodeType, string]>([
    ['guard', 'next'],
    ['decision', 'no'],
    ['condition', 'false'],
  ])('keeps what followed behind the "otherwise" output of a %s', (type, port) => {
    const before = createDefaultWorkflow();
    const { definition, nodeId } = insertNode(before, at, type);
    expect(node(definition, 'request').outputs.next).toBe(nodeId);
    expect(node(definition, nodeId).type).toBe(type);
    const { [port]: kept, ...others } = node(definition, nodeId).outputs;
    expect(kept).toBe('model');
    expect(Object.values(others).every((target) => target === null)).toBe(true);
    // The definition it was given is left alone.
    expect(before).toEqual(createDefaultWorkflow());
  });

  it.each<AddableNodeType>(['inference', 'block'])('ends an open branch with a %s', (type) => {
    const { definition, nodeId } = insertNode(open(), at, type);
    expect(ids(definition)).toEqual(['request', nodeId]);
    expect(node(definition, nodeId).type).toBe(type);
    expect(Object.values(node(definition, nodeId).outputs).filter(Boolean)).toEqual([]);
  });

  it("adds a model that follows the key's routing", () => {
    const { definition, nodeId } = insertNode(open(), at, 'inference');
    expect(node(definition, nodeId)).toMatchObject({ source: 'routing', route: null });
  });

  it('masks before the model, and only blocks after it', () => {
    const before = insertNode(createDefaultWorkflow(), at, 'guard');
    expect(node(before.definition, before.nodeId)).toMatchObject({
      label: 'Mask personal data',
      action: 'mask',
    });
    const after = insertNode(createMaskingWorkflow(), { nodeId: 'model', port: 'next' }, 'guard');
    expect(node(after.definition, after.nodeId)).toMatchObject({
      label: 'Check the answer',
      action: 'block',
      message: 'This answer was held back by a guardrail.',
      guardrail: null,
      outputs: { next: 'restore' },
    });
    expect(isAnswerStep(after.definition, after.nodeId)).toBe(true);
    expect(parseWorkflowDefinition(after.definition).ok).toBe(true);
  });

  it('changes nothing when the branch does not exist', () => {
    const definition = createDefaultWorkflow();
    for (const bad of [
      { nodeId: 'missing', port: 'next' },
      { nodeId: 'request', port: 'yes' },
    ]) {
      const result = insertNode(definition, bad, 'guard');
      expect(result.definition).toBe(definition);
      expect(result.nodeId).toBe('');
    }
  });
});

describe('connectPort', () => {
  it('joins an existing model and drops what nothing leads to any more', () => {
    const before = privacy();
    const next = connectPort(before, { nodeId: 'privacy-check', port: 'no' }, 'private');
    expect(node(next, 'privacy-check').outputs).toEqual({
      yes: 'private',
      unsure: 'private',
      no: 'private',
    });
    expect(ids(next)).not.toContain('standard');
    expect(ids(before)).toContain('standard');
  });

  it('refuses a target that is not a model, and unknown steps or outputs', () => {
    const definition = privacy();
    const at = { nodeId: 'privacy-check', port: 'no' };
    expect(connectPort(definition, at, 'already-private')).toBe(definition);
    expect(connectPort(definition, at, 'missing')).toBe(definition);
    expect(connectPort(definition, { ...at, nodeId: 'missing' }, 'private')).toBe(definition);
    expect(connectPort(definition, { ...at, port: 'next' }, 'private')).toBe(definition);
  });
});

describe('removeNode', () => {
  it('links the steps around a removed guardrail, on both sides of the model', () => {
    const next = removeNode(createMaskingWorkflow(), 'mask');
    expect(node(next, 'request').outputs.next).toBe('model');
    const added = insertNode(next, { nodeId: 'model', port: 'next' }, 'guard');
    const removed = removeNode(added.definition, added.nodeId);
    expect(node(removed, 'model').outputs.next).toBe('restore');
  });

  it('keeps the "otherwise" branch of a check and drops the other one', () => {
    const next = removeNode(gated(), 'gate');
    expect(ids(next)).toEqual(['request', 'model']);
    expect(node(next, 'request').outputs.next).toBe('model');
  });

  it('leaves the branches of a removed model open, and drops what read its answer', () => {
    const next = removeNode(createMaskingWorkflow(), 'model');
    expect(ids(next)).toEqual(['request', 'mask']);
    expect(node(next, 'mask').outputs.next).toBeNull();
  });

  it('opens every branch that led to a removed model or Block step', () => {
    const shared = removeNode(privacy(), 'private');
    expect(node(shared, 'already-private').outputs.true).toBeNull();
    expect(node(shared, 'privacy-check').outputs).toEqual({
      yes: null,
      unsure: null,
      no: 'standard',
    });
    const refused = removeNode(gated(), 'refuse');
    expect(node(refused, 'gate').outputs).toEqual({ true: null, false: 'model' });
  });

  it('never removes the request step, nor a step that does not exist', () => {
    const definition = createDefaultWorkflow();
    expect(removeNode(definition, 'request')).toBe(definition);
    expect(removeNode(definition, 'missing')).toBe(definition);
  });
});

describe('pruneUnreachable', () => {
  it('drops orphans, and survives missing targets and loops', () => {
    const definition: WorkflowDefinition = {
      version: WORKFLOW_VERSION,
      start: 'request',
      nodes: [
        { id: 'request', type: 'start', label: 'Request', outputs: { next: 'if' } },
        { ...createConditionNode('if'), outputs: { true: 'gone', false: 'guard' } },
        { ...createGuardNode('guard'), outputs: { next: 'if' } },
        { ...createInferenceNode('orphan', null), outputs: { next: 'behind' } },
        createRestoreNode('behind'),
      ],
    };
    expect(ids(pruneUnreachable(definition))).toEqual(['request', 'if', 'guard']);
  });
});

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

  it('lists the models a branch can join, and compares two workflows', () => {
    expect(connectableNodes(privacy()).map((n) => n.id)).toEqual(['private', 'standard']);
    expect(sameDefinition(privacy(), privacy())).toBe(true);
    expect(sameDefinition(privacy(), createDefaultWorkflow())).toBe(false);
  });
});
