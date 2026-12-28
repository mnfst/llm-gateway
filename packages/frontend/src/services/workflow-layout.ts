import {
  WORKFLOW_PORTS,
  type WorkflowDefinition,
  type WorkflowNode,
  type WorkflowRunResult,
} from 'manifest-shared';
import { connectorPath, pointOnConnector } from './workflow-geometry.js';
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

export { END_ID, addItemId };

/**
 * Auto-layout for the workflow canvas. Steps are never dragged: columns follow
 * the order of execution (left to right) and rows follow the branches (the
 * "true" / "yes" branch on top), so the picture always reads like the flow.
 * Every model sits in one column: what is left of it runs on the request,
 * what is right of it runs on the answer.
 */
export const NODE_W = 252;
export const NODE_H = 72;
export const COL_GAP = 80;
export const ROW_GAP = 44;
export const CANVAS_PAD = 44;
/** Room above the steps for the names of the zones (before, model, after). */
export const ZONE_HEAD = 30;
export const END_W = 124;
/** The response sits closer to the models than a full column: its connectors carry no label. */
export const END_GAP = 84;
export const END_H = 48;
export const ADD_W = 140;
export const ADD_H = 48;
/** Where the "+" sits along a connector: past the branch label, before the arrow. */
const INSERT_AT = 0.62;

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

export interface LayoutEdge {
  id: string;
  from: string;
  port: string | null;
  to: string;
  /** Branch name shown next to the source (true / false / yes / no). */
  label: string | null;
  kind: 'branch' | 'open' | 'end';
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  path: string;
  mid: { x: number; y: number };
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

export function edgeId(from: string, port: string | null): string {
  return `${from}:${port ?? 'end'}`;
}

/** Vertical offset of an output handle on its step, from the top of the card. */
export function portOffset(node: WorkflowNode, port: string): number {
  const ports = WORKFLOW_PORTS[node.type];
  if (ports.length < 2) return NODE_H / 2;
  return ports.indexOf(port) === 0 ? Math.round(NODE_H * 0.3) : Math.round(NODE_H * 0.7);
}

function colX(column: number): number {
  return CANVAS_PAD + column * (NODE_W + COL_GAP);
}

function endX(lastColumn: number): number {
  return colX(lastColumn) + NODE_W + END_GAP;
}

function rowY(row: number, height: number): number {
  return CANVAS_PAD + ZONE_HEAD + row * (NODE_H + ROW_GAP) + (NODE_H - height) / 2;
}

function buildItems(definition: WorkflowDefinition, nodes: NodeMap, grid: Grid): LayoutItem[] {
  const items: LayoutItem[] = [];
  // Rows of the steps the response follows.
  const lastRows: number[] = [];
  for (const [id, column] of grid.column) {
    const row = grid.row.get(id) ?? 0;
    const node = nodes.get(id);
    if (node) {
      const ports = WORKFLOW_PORTS[node.type];
      if (ports.some((port) => childId(nodes, node, port) === END_ID)) lastRows.push(row);
      items.push({
        id,
        kind: 'node',
        x: colX(column),
        y: rowY(row, NODE_H),
        width: NODE_W,
        height: NODE_H,
      });
      continue;
    }
    const [, nodeId = '', port = ''] = id.split(':');
    items.push({
      id,
      kind: 'add',
      x: colX(column),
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
    x: endX(grid.lastColumn),
    y: rowY(endRow, END_H),
    width: END_W,
    height: END_H,
  });
  return items;
}

function buildEdges(
  definition: WorkflowDefinition,
  nodes: NodeMap,
  items: Map<string, LayoutItem>,
): LayoutEdge[] {
  const edges: LayoutEdge[] = [];
  const connect = (
    node: WorkflowNode,
    port: string | null,
    to: string,
    kind: LayoutEdge['kind'],
  ): void => {
    const source = items.get(node.id);
    const target = items.get(to);
    if (!source || !target) return;
    const sx = source.x + source.width;
    const sy = source.y + (port ? portOffset(node, port) : NODE_H / 2);
    const tx = target.x;
    const ty = target.y + target.height / 2;
    edges.push({
      id: edgeId(node.id, port),
      from: node.id,
      port,
      to,
      label: port && WORKFLOW_PORTS[node.type].length > 1 ? port : null,
      kind,
      sx,
      sy,
      tx,
      ty,
      path: connectorPath(sx, sy, tx, ty),
      mid: pointOnConnector(sx, sy, tx, ty, INSERT_AT),
    });
  };
  for (const node of definition.nodes) {
    for (const port of WORKFLOW_PORTS[node.type]) {
      const to = childId(nodes, node, port);
      connect(node, port, to, to === END_ID ? 'end' : nodes.has(to) ? 'branch' : 'open');
    }
  }
  return edges;
}

const ZONE_PAD = COL_GAP / 2 - 5;

/** The bands behind the steps. "After" only shows once a step runs on the answer. */
function buildZones(grid: Grid): LayoutZone[] {
  const band = (from: number, to: number) => ({
    x: colX(from) - ZONE_PAD,
    width: colX(to) + NODE_W + ZONE_PAD - (colX(from) - ZONE_PAD),
  });
  const zones: LayoutZone[] = [
    { id: 'before', label: 'Before the model', ...band(0, grid.modelColumn - 1) },
    { id: 'model', label: 'Model', ...band(grid.modelColumn, grid.modelColumn) },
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
  assignRows(definition, nodes, grid);
  const items = buildItems(definition, nodes, grid);
  const edges = buildEdges(definition, nodes, new Map(items.map((item) => [item.id, item])));
  const rows = Math.max(grid.rows, 1);
  return {
    items,
    edges,
    zones: buildZones(grid),
    width: endX(grid.lastColumn) + END_W + CANVAS_PAD,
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
