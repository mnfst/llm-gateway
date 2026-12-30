import { workflowPorts, type WorkflowDefinition, type WorkflowNode } from 'manifest-shared';
import { connectorPath, pointOnConnector } from './workflow-geometry.js';
import { END_ID, childId, type NodeMap } from './workflow-grid.js';
import { portLabel } from './workflow-branches.js';
import { INSERT_R, LABEL_X, labelWidth, portOffset } from './workflow-metrics.js';

/** The connectors of the workflow canvas: one per branch of every step. */

/** Where the "+" sits along a connector: past the branch label, before the arrow. */
const INSERT_AT = 0.62;
/** The furthest the "+" is pushed along a connector to clear a long branch name. */
const INSERT_MAX = 0.86;
const INSERT_STEP = 0.04;
/** Closer than this to the height of the name, the "+" would sit on it. */
const LABEL_REACH = 20;

/** The part of a placed item a connector needs. */
export interface EdgeAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutEdge {
  id: string;
  from: string;
  port: string | null;
  to: string;
  /** Branch name shown next to the source (yes / no, an option, or the name of an If branch). */
  label: string | null;
  kind: 'branch' | 'open' | 'end';
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  path: string;
  mid: { x: number; y: number };
}

export function edgeId(from: string, port: string | null): string {
  return `${from}:${port ?? 'end'}`;
}

/**
 * Where the "+" that inserts a step sits on a connector. A connector that
 * leaves level with its branch name carries the "+" past the name.
 */
export function insertPoint(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  label: string | null,
): { x: number; y: number } {
  const clear = sx + LABEL_X + labelWidth(label) + 4 + INSERT_R;
  let at = INSERT_AT;
  let point = pointOnConnector(sx, sy, tx, ty, at);
  while (label && at < INSERT_MAX && point.x < clear && Math.abs(point.y - sy) < LABEL_REACH) {
    at += INSERT_STEP;
    point = pointOnConnector(sx, sy, tx, ty, at);
  }
  return point;
}

function edgeKind(nodes: NodeMap, to: string): LayoutEdge['kind'] {
  if (to === END_ID) return 'end';
  return nodes.has(to) ? 'branch' : 'open';
}

function buildEdge(
  node: WorkflowNode,
  port: string,
  to: string,
  nodes: NodeMap,
  items: Map<string, EdgeAnchor>,
): LayoutEdge | null {
  const source = items.get(node.id);
  const target = items.get(to);
  if (!source || !target) return null;
  const label = workflowPorts(node).length > 1 ? portLabel(node, port) : null;
  const sx = source.x + source.width;
  const sy = source.y + portOffset(node, port);
  const tx = target.x;
  const ty = target.y + target.height / 2;
  return {
    id: edgeId(node.id, port),
    from: node.id,
    port,
    to,
    label,
    kind: edgeKind(nodes, to),
    sx,
    sy,
    tx,
    ty,
    path: connectorPath(sx, sy, tx, ty),
    mid: insertPoint(sx, sy, tx, ty, label),
  };
}

export function buildEdges(
  definition: WorkflowDefinition,
  nodes: NodeMap,
  items: Map<string, EdgeAnchor>,
): LayoutEdge[] {
  const edges: LayoutEdge[] = [];
  for (const node of definition.nodes) {
    for (const port of workflowPorts(node)) {
      const edge = buildEdge(node, port, childId(nodes, node, port), nodes, items);
      if (edge) edges.push(edge);
    }
  }
  return edges;
}
