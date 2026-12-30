import { describe, expect, it } from 'vitest';
import { createDecisionWorkflow, type WorkflowDefinition } from 'manifest-shared';
import { pointOnConnector } from '../../src/services/workflow-geometry';
import { END_ID } from '../../src/services/workflow-grid';
import {
  buildEdges,
  edgeId,
  insertPoint,
  type EdgeAnchor,
} from '../../src/services/workflow-layout-edges';

const box = (x: number, y: number): EdgeAnchor => ({ x, y, width: 100, height: 72 });
const mapOf = (definition: WorkflowDefinition) =>
  new Map(definition.nodes.map((node) => [node.id, node]));

describe('edgeId', () => {
  it('names a connector after its step and its branch', () => {
    expect(edgeId('risk', 'yes')).toBe('risk:yes');
    expect(edgeId('model', null)).toBe('model:end');
  });
});

describe('insertPoint', () => {
  it('sits at the same place on a connector without a branch name', () => {
    expect(insertPoint(0, 0, 80, 0, null)).toEqual(pointOnConnector(0, 0, 80, 0, 0.62));
  });

  it('stays where it is when the name is short, or the connector leaves its height', () => {
    expect(insertPoint(0, 0, 80, 0, 'yes')).toEqual(pointOnConnector(0, 0, 80, 0, 0.62));
    expect(insertPoint(0, 0, 80, 200, 'unsure')).toEqual(pointOnConnector(0, 0, 80, 200, 0.62));
  });

  it('moves past a name it would sit on', () => {
    const point = insertPoint(0, 0, 87, 0, 'unsure');
    expect(point.x).toBeGreaterThan(pointOnConnector(0, 0, 87, 0, 0.62).x);
    expect(point.x).toBeGreaterThanOrEqual(12 + 38 + 4 + 11);
  });

  it('never goes as far as the arrow', () => {
    const point = insertPoint(0, 0, 80, 0, 'a-very-long-option-name-indeed');
    expect(point.x).toBeGreaterThan(pointOnConnector(0, 0, 80, 0, 0.82).x);
    expect(point.x).toBeLessThan(pointOnConnector(0, 0, 80, 0, 0.92).x);
  });
});

describe('buildEdges', () => {
  const definition = createDecisionWorkflow();
  const items = new Map<string, EdgeAnchor>([
    ['request', box(0, 100)],
    ['risk', box(200, 100)],
    ['blocked', box(400, 0)],
    ['review', box(400, 100)],
    ['model', box(400, 200)],
    [END_ID, box(600, 200)],
  ]);

  it('draws one connector per branch, from its own handle', () => {
    const edges = buildEdges(definition, mapOf(definition), items);
    expect(edges.map((edge) => edge.id)).toEqual([
      'request:next',
      'risk:yes',
      'risk:unsure',
      'risk:no',
      'model:next',
    ]);
    const byId = new Map(edges.map((edge) => [edge.id, edge]));
    expect(byId.get('request:next')).toMatchObject({
      label: null,
      kind: 'branch',
      sx: 100,
      sy: 136,
    });
    expect(byId.get('risk:yes')).toMatchObject({ label: 'yes', to: 'blocked', sy: 118, ty: 36 });
    expect(byId.get('risk:unsure')).toMatchObject({ label: 'unsure', sy: 136, tx: 400 });
    expect(byId.get('risk:no')).toMatchObject({ label: 'no', sy: 154 });
    expect(byId.get('model:next')).toMatchObject({ kind: 'end', to: END_ID, label: null });
    expect(byId.get('risk:yes')!.path).toMatch(/^M 300 118 C /);
  });

  it('marks a branch that leads nowhere yet, and skips what has no place', () => {
    const open: WorkflowDefinition = {
      ...definition,
      nodes: definition.nodes.map((node) =>
        node.id === 'risk' ? { ...node, outputs: { ...node.outputs, unsure: null } } : node,
      ),
    };
    const placed = new Map(items);
    placed.set('add:risk:unsure', box(400, 100));
    placed.delete('blocked');
    placed.delete('model');
    const edges = buildEdges(open, mapOf(open), placed);
    expect(edges.map((edge) => [edge.id, edge.kind])).toEqual([
      ['request:next', 'branch'],
      ['risk:unsure', 'open'],
    ]);
  });
});
