import { workflowPorts, type WorkflowDefinition, type WorkflowRunResult } from 'manifest-shared';
import type { PortRef } from './workflow-graph.js';
import {
  END_ID,
  addItemId,
  assignColumns,
  assignRows,
  childId,
  type Grid,
  type NodeMap,
} from './workflow-grid.js';
import { buildEdges, edgeId, type LayoutEdge } from './workflow-layout-edges.js';
import {
  COL_GAP,
  NODE_H,
  NODE_W,
  ROW_GAP,
  gapAfter,
  nodeHeight,
  nodeRows,
} from './workflow-metrics.js';

export { END_ID, addItemId, edgeId };
export type { LayoutEdge };

/**
 * Auto-layout for the workflow canvas. Steps are never dragged: columns follow
 * the order of execution (left to right) and rows follow the branches (the
 * "true" / "yes" branch on top), so the picture always reads like the flow.
 * Every model sits in one column: what is left of it runs on the request,
 * what is right of it runs on the answer.
 */
export const CANVAS_PAD = 44;
/** Room above the steps for the names of the zones (before, model, after). */
export const ZONE_HEAD = 30;
export const END_W = 124;
/** The response sits closer to the models than a full column: its connectors carry no label. */
export const END_GAP = 84;
export const END_H = 48;
export const ADD_W = 140;
export const ADD_H = 48;

export type LayoutItemKind = 'node' | 'add' | 'end';

export interface LayoutItem {
  id: string;
  kind: LayoutItemKind;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Open branch an "add" item stands for. */
  parent?: PortRef;
}

/** A band of the canvas: the steps before the model, the model, the steps on its answer. */
export interface LayoutZone {
  id: 'before' | 'model' | 'after';
  label: string;
  x: number;
  width: number;
}

export interface WorkflowLayout {
  items: LayoutItem[];
  edges: LayoutEdge[];
  zones: LayoutZone[];
  width: number;
  height: number;
}

/** Left edge of every column: a column sits further from one whose branch names are long. */
function columnXs(nodes: NodeMap, grid: Grid): number[] {
  const gaps: number[] = [];
  for (const [id, column] of grid.column) {
    gaps[column] = Math.max(gaps[column] ?? COL_GAP, gapAfter(nodes.get(id)));
  }
  const xs = [CANVAS_PAD];
  for (let column = 0; column < grid.lastColumn; column += 1) {
    xs.push(xs[column]! + NODE_W + (gaps[column] ?? COL_GAP));
  }
  return xs;
}

function endX(xs: number[]): number {
  return xs[xs.length - 1]! + NODE_W + END_GAP;
}

function rowY(row: number, height: number): number {
  return CANVAS_PAD + ZONE_HEAD + row * (NODE_H + ROW_GAP) + (NODE_H - height) / 2;
}

function buildItems(
  definition: WorkflowDefinition,
  nodes: NodeMap,
  grid: Grid,
  xs: number[],
): LayoutItem[] {
  const items: LayoutItem[] = [];
  // Rows of the steps the response follows.
  const lastRows: number[] = [];
  for (const [id, column] of grid.column) {
    const row = grid.row.get(id) ?? 0;
    const node = nodes.get(id);
    if (node) {
      const ports = workflowPorts(node);
      if (ports.some((port) => childId(nodes, node, port) === END_ID)) lastRows.push(row);
      const height = nodeHeight(node);
      const y = rowY(row, height);
      items.push({ id, kind: 'node', x: xs[column]!, y, width: NODE_W, height });
      continue;
    }
    const [, nodeId = '', port = ''] = id.split(':');
    items.push({
      id,
      kind: 'add',
      x: xs[column]!,
      y: rowY(row, ADD_H),
      width: ADD_W,
      height: ADD_H,
      parent: { nodeId, port },
    });
  }
  const endRow =
    lastRows.length > 0
      ? lastRows.reduce((sum, row) => sum + row, 0) / lastRows.length
      : (grid.row.get(definition.start) ?? 0);
  items.push({
    id: END_ID,
    kind: 'end',
    x: endX(xs),
    y: rowY(endRow, END_H),
    width: END_W,
    height: END_H,
  });
  return items;
}

const ZONE_PAD = COL_GAP / 2 - 5;

/** The middle band holds the models, and the Block steps that end a path level with them. */
function modelZoneLabel(nodes: NodeMap, grid: Grid): string {
  for (const [id, column] of grid.column) {
    if (column === grid.modelColumn && nodes.get(id)?.type === 'block') return 'Model or block';
  }
  return 'Model';
}

/** The bands behind the steps. "After" only shows once a step runs on the answer. */
function buildZones(nodes: NodeMap, grid: Grid, xs: number[]): LayoutZone[] {
  const band = (from: number, to: number) => ({
    x: xs[from]! - ZONE_PAD,
    width: xs[to]! + NODE_W + ZONE_PAD - (xs[from]! - ZONE_PAD),
  });
  const zones: LayoutZone[] = [
    { id: 'before', label: 'Before the model', ...band(0, grid.modelColumn - 1) },
    {
      id: 'model',
      label: modelZoneLabel(nodes, grid),
      ...band(grid.modelColumn, grid.modelColumn),
    },
  ];
  if (grid.lastColumn > grid.modelColumn) {
    const after = band(grid.modelColumn + 1, grid.lastColumn);
    zones.push({ id: 'after', label: 'After the model', ...after });
  }
  return zones;
}

export function layoutWorkflow(definition: WorkflowDefinition): WorkflowLayout {
  const nodes = new Map(definition.nodes.map((node) => [node.id, node]));
  const grid = assignColumns(definition, nodes);
  assignRows(definition, nodes, grid, nodeRows);
  const xs = columnXs(nodes, grid);
  const items = buildItems(definition, nodes, grid, xs);
  const edges = buildEdges(definition, nodes, new Map(items.map((item) => [item.id, item])));
  const rows = Math.max(grid.rows, 1);
  return {
    items,
    edges,
    zones: buildZones(nodes, grid, xs),
    width: endX(xs) + END_W + CANVAS_PAD,
    height: CANVAS_PAD * 2 + ZONE_HEAD + rows * NODE_H + (rows - 1) * ROW_GAP,
  };
}

export interface WorkflowHighlight {
  nodes: Set<string>;
  edges: Set<string>;
}

/** Steps and branches a run went through, for lighting the path on the canvas. */
export function highlightForRun(result: WorkflowRunResult | null | undefined): WorkflowHighlight {
  const highlight: WorkflowHighlight = { nodes: new Set(), edges: new Set() };
  if (!result) return highlight;
  for (const step of result.steps) {
    highlight.nodes.add(step.nodeId);
    if (step.output) highlight.edges.add(edgeId(step.nodeId, step.output));
  }
  // A run that reached its model goes on to the response; a refused one stops on its step.
  if (result.outcome === 'model') highlight.nodes.add(END_ID);
  return highlight;
}
