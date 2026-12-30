import {
  WORKFLOW_ENDS_ON_RESPONSE,
  workflowPorts,
  type WorkflowDefinition,
  type WorkflowNode,
} from 'manifest-shared';
import type { PortRef } from './workflow-graph.js';

/**
 * Where each step of a workflow sits on the canvas grid: its column (the order
 * of execution) and its row (the branch). `workflow-layout.ts` turns the grid
 * into positions.
 */

export const END_ID = '__end__';

export function addItemId(at: PortRef): string {
  return `add:${at.nodeId}:${at.port}`;
}

export interface Grid {
  column: Map<string, number>;
  row: Map<string, number>;
  rows: number;
  /** Column of the models. */
  modelColumn: number;
  /** Last column that holds a step: the response comes right after it. */
  lastColumn: number;
}

export type NodeMap = Map<string, WorkflowNode>;

/**
 * What a branch leads to: a step, the response (nothing has to follow a model
 * or a step on its answer), or the placeholder of an open (or broken) branch.
 */
export function childId(nodes: NodeMap, node: WorkflowNode, port: string): string {
  const target = node.outputs[port];
  if (target && nodes.has(target)) return target;
  if (WORKFLOW_ENDS_ON_RESPONSE.includes(node.type) || isOnAnswer(nodes, node)) return END_ID;
  return addItemId({ nodeId: node.id, port });
}

/** True for a step chained behind a model: it works on the answer. */
export function isOnAnswer(nodes: NodeMap, node: WorkflowNode): boolean {
  for (const model of nodes.values()) {
    if (model.type === 'inference' && stepsOnAnswer(nodes, model).includes(node)) return true;
  }
  return false;
}

/** The steps chained behind a model, in order. */
export function stepsOnAnswer(nodes: NodeMap, model: WorkflowNode): WorkflowNode[] {
  const chain: WorkflowNode[] = [];
  let next = nodes.get(model.outputs.next ?? '');
  while (next && next.type !== 'inference' && !chain.includes(next)) {
    chain.push(next);
    next = nodes.get(next.outputs.next ?? '');
  }
  return chain;
}

export function assignColumns(definition: WorkflowDefinition, nodes: NodeMap): Grid {
  const column = new Map<string, number>();
  const limit = definition.nodes.length + 1;
  const visit = (id: string, depth: number): void => {
    if (id === END_ID || depth > limit || (column.get(id) ?? -1) >= depth) return;
    column.set(id, depth);
    const node = nodes.get(id);
    // What follows a model is placed from the model's column, below.
    if (!node || node.type === 'inference') return;
    for (const port of workflowPorts(node)) visit(childId(nodes, node, port), depth + 1);
  };
  visit(definition.start, 0);
  let modelColumn = 1;
  for (const depth of column.values()) modelColumn = Math.max(modelColumn, depth);
  let lastColumn = modelColumn;
  for (const node of nodes.values()) {
    if (node.type !== 'inference' || !column.has(node.id)) continue;
    column.set(node.id, modelColumn);
    stepsOnAnswer(nodes, node).forEach((step, index) => {
      const at = Math.max(column.get(step.id) ?? 0, modelColumn + index + 1);
      column.set(step.id, at);
      lastColumn = Math.max(lastColumn, at);
    });
  }
  return { column, row: new Map(), rows: 0, modelColumn, lastColumn };
}

/**
 * Rows: leaves take the next free row in branch order; a step sits mid-way
 * across its own leaves. `rowsOf` says how many rows a step is tall: one with
 * many branches that all lead to the same place still gets the room it needs.
 */
export function assignRows(
  definition: WorkflowDefinition,
  nodes: NodeMap,
  grid: Grid,
  rowsOf: (node: WorkflowNode) => number = () => 1,
) {
  const place = (id: string): [number, number] | null => {
    if (id === END_ID || grid.row.has(id)) return null;
    const node = nodes.get(id);
    const ports = node ? workflowPorts(node) : [];
    if (!node || ports.length === 0) {
      grid.row.set(id, grid.rows);
      grid.rows += 1;
      return [grid.rows - 1, grid.rows - 1];
    }
    grid.row.set(id, -1);
    let range: [number, number] | null = null;
    for (const port of ports) {
      const child = place(childId(nodes, node, port));
      if (!child) continue;
      range = range ? [Math.min(range[0], child[0]), Math.max(range[1], child[1])] : child;
    }
    if (!range) {
      range = [grid.rows, grid.rows];
      grid.rows += 1;
    }
    // The rows placed last are the last ones of the grid: a tall step takes more after them.
    const missing = Math.max(0, rowsOf(node) - (range[1] - range[0] + 1));
    grid.rows += missing;
    range = [range[0], range[1] + missing];
    grid.row.set(id, (range[0] + range[1]) / 2);
    return range;
  };
  place(definition.start);
}
