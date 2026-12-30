import { workflowPorts, type WorkflowNode } from 'manifest-shared';
import { portLabel } from './workflow-branches.js';

/**
 * Sizes of the steps on the workflow canvas, and the room their branches need.
 * A step is one row tall and one column wide; a step with many branches is
 * taller, and one whose branches have long names sits further from the next.
 */
export const NODE_W = 252;
export const NODE_H = 72;
/** A Model step says three things: its route, its model, and how the answer leaves. */
export const MODEL_H = 84;
export const COL_GAP = 80;
export const ROW_GAP = 44;
/** Room one branch takes on the side of a step that has three or more. */
export const PORT_GAP = 18;
/** Where the name of a branch starts, right of its step. */
export const LABEL_X = 12;
/** The widest a branch name is drawn: `.wf-edge-label` cuts the rest. */
export const LABEL_MAX_W = 140;
/** Half the "+" that inserts a step on a connector. */
export const INSERT_R = 11;
/** Past a branch name: a breath, the "+", and the arrow of the connector. */
const AFTER_LABEL = 4 + INSERT_R * 2 + 11;
/** An estimate: the canvas is laid out without measuring text. */
const LABEL_CHAR_W = 6.2;

/** Height of a step: one row, and more once it has more than three branches. */
export function nodeHeight(node: WorkflowNode): number {
  const base = node.type === 'inference' ? MODEL_H : NODE_H;
  return Math.max(base, (workflowPorts(node).length + 1) * PORT_GAP);
}

/** How many rows a step is tall. Up to half a gap above and below it is its own. */
export function nodeRows(node: WorkflowNode): number {
  return Math.ceil(nodeHeight(node) / (NODE_H + ROW_GAP));
}

/** Vertical offset of an output handle on its step, from the top of the card. */
export function portOffset(node: WorkflowNode, port: string): number {
  const ports = workflowPorts(node);
  const height = nodeHeight(node);
  if (ports.length < 2) return height / 2;
  const index = Math.max(0, ports.indexOf(port));
  if (ports.length === 2) return Math.round(height * (index === 0 ? 0.3 : 0.7));
  // Three branches or more: one every `PORT_GAP`, centred on the card.
  return (height - (ports.length - 1) * PORT_GAP) / 2 + index * PORT_GAP;
}

/** Width the name of a branch takes next to its step. */
export function labelWidth(label: string | null): number {
  return label ? Math.min(LABEL_MAX_W, Math.ceil(label.length * LABEL_CHAR_W)) : 0;
}

/** Room between a step and the next column: more when the names of its branches are long. */
export function gapAfter(node: WorkflowNode | undefined): number {
  const ports = node ? workflowPorts(node) : [];
  if (ports.length < 2) return COL_GAP;
  const widest = Math.max(...ports.map((port) => labelWidth(portLabel(node, port))));
  return Math.max(COL_GAP, LABEL_X + widest + AFTER_LABEL);
}
