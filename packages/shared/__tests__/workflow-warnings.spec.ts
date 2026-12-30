import type { WorkflowDefinition, WorkflowNode } from '../src/workflow';
import { workflowWarnings } from '../src/workflow-issues';
import { createWorkflowFromTemplate } from '../src/workflow-template-list';
import {
  createBlockNode,
  createConditionNode,
  createGuardNode,
  createInferenceNode,
  createRestoreNode,
  startNode,
  workflow,
} from '../src/workflow-templates';

const flow = (...nodes: WorkflowNode[]): WorkflowDefinition =>
  workflow([startNode(nodes[0]!.id), ...nodes]);
const mask = (next: string | null, over: Partial<ReturnType<typeof createGuardNode>> = {}) => ({
  ...createGuardNode('mask'),
  outputs: { next },
  ...over,
});
const model = (id: string, next: string | null = null) => ({
  ...createInferenceNode(id, null),
  outputs: { next },
});

describe('workflowWarnings', () => {
  it('says nothing about the templates', () => {
    for (const id of ['masking', 'policy', 'injection', 'decision', 'privacy'] as const) {
      expect(workflowWarnings(createWorkflowFromTemplate(id))).toEqual([]);
    }
  });

  it('warns about a step that masks before a model whose answer is not restored', () => {
    expect(workflowWarnings(flow(mask('m'), model('m')))).toEqual([
      {
        nodeId: 'mask',
        code: 'mask_without_restore',
        message:
          'Mask personal data: the answer keeps the placeholders, add a Restore data step after the model to put the values back',
      },
    ]);
  });

  it('names a step without a name by its kind', () => {
    const [warning] = workflowWarnings(flow(mask('m', { label: '' }), model('m')));
    expect(warning?.message).toMatch(/^Guardrail: /);
  });

  it('is quiet once a Restore step reads the answer, even behind another step', () => {
    const check = { ...createGuardNode('check'), action: 'block' as const };
    const nodes = [
      mask('m'),
      model('m', 'check'),
      { ...check, outputs: { next: 'restore' } },
      createRestoreNode('restore'),
    ];
    expect(workflowWarnings(flow(...nodes))).toEqual([]);
  });

  it('warns when one of the models the request can reach has no Restore step', () => {
    const branch = { ...createConditionNode('if'), outputs: { true: 'a', false: 'b' } };
    const nodes = [mask('if'), branch, model('a', 'restore'), createRestoreNode('restore')];
    expect(workflowWarnings(flow(...nodes, model('b')))).toHaveLength(1);
    // Both branches lead to the same restored model: nothing to say.
    const joined = { ...branch, outputs: { true: 'a', false: 'a' } };
    expect(workflowWarnings(flow(mask('if'), joined, ...nodes.slice(2)))).toEqual([]);
  });

  it('says nothing about a step that redacts or blocks, an open branch or a refusal', () => {
    expect(workflowWarnings(flow(mask('m', { action: 'redact' }), model('m')))).toEqual([]);
    expect(workflowWarnings(flow(mask('m', { action: 'block' }), model('m')))).toEqual([]);
    expect(workflowWarnings(flow(mask(null)))).toEqual([]);
    expect(workflowWarnings(flow(mask('gone')))).toEqual([]);
    expect(workflowWarnings(flow(mask('stop'), createBlockNode('stop')))).toEqual([]);
  });

  it('leaves a masking step placed after the model to the issues', () => {
    const after = { ...createGuardNode('late'), outputs: { next: null } };
    expect(workflowWarnings(flow(model('m', 'late'), after))).toEqual([]);
  });

  it('stops on a chain that loops behind a model', () => {
    const a = { ...createGuardNode('a'), action: 'block' as const, outputs: { next: 'b' } };
    const b = { ...createGuardNode('b'), action: 'block' as const, outputs: { next: 'a' } };
    expect(workflowWarnings(flow(mask('m'), model('m', 'a'), a, b))).toHaveLength(1);
  });
});
