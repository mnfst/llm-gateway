import { describe, expect, it } from 'vitest';
import {
  createBlockNode,
  createConditionNode,
  createDecisionWorkflow,
  createDefaultWorkflow,
  createInferenceNode,
  createMaskingWorkflow,
  startNode,
  workflow,
  type WorkflowDefinition,
  type WorkflowRunResult,
} from 'manifest-shared';
import {
  CANVAS_PAD,
  END_GAP,
  END_ID,
  END_W,
  ZONE_HEAD,
  highlightForRun,
  layoutWorkflow,
} from '../../src/services/workflow-layout';
import { COL_GAP, NODE_H, NODE_W, ROW_GAP } from '../../src/services/workflow-metrics';

const itemsOf = (definition: WorkflowDefinition) =>
  new Map(layoutWorkflow(definition).items.map((item) => [item.id, item]));
/** The decision workflow, its step turned into a choice between `names`. */
function choiceWorkflow(names: string[], outputs: Record<string, string | null>) {
  const definition = createDecisionWorkflow();
  return {
    ...definition,
    nodes: definition.nodes.map((node) =>
      node.type === 'decision'
        ? {
            ...node,
            kind: 'choice' as const,
            choices: names.map((value) => ({ value, description: '' })),
            outputs,
          }
        : node,
    ),
  };
}

describe('layoutWorkflow', () => {
  it('lays the default workflow out on one row', () => {
    const layout = layoutWorkflow(createDefaultWorkflow());
    const [start, model, end] = layout.items;
    expect(start).toMatchObject({ kind: 'node', x: CANVAS_PAD, y: CANVAS_PAD + ZONE_HEAD });
    expect(model).toMatchObject({ x: CANVAS_PAD + NODE_W + COL_GAP, height: NODE_H });
    expect(end).toMatchObject({ id: END_ID, kind: 'end', x: model!.x + NODE_W + END_GAP });
    expect(layout.zones.map((zone) => zone.id)).toEqual(['before', 'model']);
    expect(layout.width).toBe(end!.x + END_W + CANVAS_PAD);
    expect(layout.height).toBe(CANVAS_PAD * 2 + ZONE_HEAD + NODE_H);
    expect(layout.edges.map((edge) => edge.id)).toEqual(['request:next', 'model:next']);
  });

  it('says the middle zone also holds the Block steps that sit in it', () => {
    const refusing = workflow([
      startNode('gate'),
      { ...createConditionNode('gate'), outputs: { true: 'refuse', false: 'model' } },
      createBlockNode('refuse'),
      createInferenceNode('model', null),
    ]);
    const zone = layoutWorkflow(refusing).zones.find((z) => z.id === 'model');
    expect(zone?.label).toBe('Model or block');
  });

  it('shows the zone after the model once a step runs on the answer', () => {
    const layout = layoutWorkflow(createMaskingWorkflow());
    expect(layout.zones.map((zone) => zone.label)).toEqual([
      'Before the model',
      'Model',
      'After the model',
    ]);
  });

  it('gives each branch of a decision its row, and room for the names of the branches', () => {
    const items = itemsOf(createDecisionWorkflow());
    const risk = items.get('risk')!;
    expect(items.get('blocked')!.y).toBeLessThan(items.get('review')!.y);
    expect(items.get('review')!.y).toBeLessThan(items.get('model')!.y);
    expect(risk.y).toBe(items.get('review')!.y);
    // "unsure" is longer than the default gap between two columns.
    expect(items.get('review')!.x - (risk.x + NODE_W)).toBe(87);
    // The response follows the model, the only step that leads to it.
    expect(items.get(END_ID)!.y + 24).toBe(items.get('model')!.y + NODE_H / 2);
    expect(layoutWorkflow(createDecisionWorkflow()).height).toBe(
      CANVAS_PAD * 2 + ZONE_HEAD + 3 * NODE_H + 2 * ROW_GAP,
    );
  });

  it('makes a step with many branches taller, and keeps the rows it needs', () => {
    const names = ['a', 'b', 'c', 'd', 'e'];
    const outputs = Object.fromEntries([...names, 'unsure'].map((name) => [name, 'model']));
    const layout = layoutWorkflow(choiceWorkflow(names, outputs));
    const risk = layout.items.find((item) => item.id === 'risk')!;
    expect(risk.height).toBe(126);
    expect(layout.height).toBe(CANVAS_PAD * 2 + ZONE_HEAD + 2 * NODE_H + ROW_GAP);
    expect(layout.edges.filter((edge) => edge.from === 'risk')).toHaveLength(6);
    expect(risk.y).toBeGreaterThanOrEqual(CANVAS_PAD + ZONE_HEAD);
  });

  it('puts a placeholder on a branch that leads nowhere yet', () => {
    const layout = layoutWorkflow(choiceWorkflow(['billing'], { billing: 'model', unsure: null }));
    const add = layout.items.find((item) => item.kind === 'add')!;
    expect(add).toMatchObject({
      id: 'add:risk:unsure',
      parent: { nodeId: 'risk', port: 'unsure' },
    });
    expect(layout.edges.find((edge) => edge.id === 'risk:unsure')!.kind).toBe('open');
  });

  it('places the response on the row of the first step when nothing leads to it', () => {
    const start = createDefaultWorkflow().nodes[0]!;
    const definition: WorkflowDefinition = {
      ...createDefaultWorkflow(),
      nodes: [{ ...start, outputs: { next: 'stop' } }, createBlockNode('stop')],
    };
    const items = itemsOf(definition);
    expect(items.get(END_ID)!.y + 24).toBe(items.get('request')!.y + NODE_H / 2);
  });
});

describe('highlightForRun', () => {
  const run = (over: Partial<WorkflowRunResult>): WorkflowRunResult => ({
    steps: [],
    outcome: 'model',
    inferenceNodeId: 'model',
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
  const step = (nodeId: string, output: string | null) => ({
    nodeId,
    type: 'decision' as const,
    label: '',
    phase: 'request' as const,
    output,
    durationMs: 1,
    detail: {},
  });

  it('lights nothing without a run', () => {
    expect(highlightForRun(null).nodes.size).toBe(0);
    expect(highlightForRun(undefined).edges.size).toBe(0);
  });

  it('lights the steps and branches a run took, up to the response', () => {
    const lit = highlightForRun(run({ steps: [step('risk', 'no'), step('model', 'next')] }));
    expect([...lit.nodes]).toEqual(['risk', 'model', END_ID]);
    expect([...lit.edges]).toEqual(['risk:no', 'model:next']);
  });

  it('stops on the step that held the request', () => {
    const lit = highlightForRun(
      run({ outcome: 'review', steps: [step('risk', 'unsure'), step('review', null)] }),
    );
    expect([...lit.nodes]).toEqual(['risk', 'review']);
    expect([...lit.edges]).toEqual(['risk:unsure']);
  });
});
