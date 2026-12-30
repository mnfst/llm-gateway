import { findWorkflowNode, type WorkflowDefinition, type WorkflowTraceStep } from 'manifest-shared';
import { OTHERWISE_LABEL, portLabel } from './workflow-branches.js';
import { findRoute, type KeyRoute } from './workflow-route-view.js';

/**
 * What gives a run its names: the steps as they are now, and the routes of the
 * key. A run only keeps ids (a branch, a custom tier), never a name.
 */
export interface RunNames {
  definition: WorkflowDefinition | null;
  routes: readonly KeyRoute[];
}

export const NO_RUN_NAMES: RunNames = { definition: null, routes: [] };
export const DEFAULT_ROUTE_LABEL = 'Default route';

/** The name of a route a run took: "Default route", the tier's name, or its id once it is gone. */
export function runRouteName(tier: string | null, names: RunNames): string {
  if (tier === null) return DEFAULT_ROUTE_LABEL;
  return findRoute(names.routes, tier)?.name ?? tier;
}

/**
 * The branch an If step took in a run, by its name today. "Otherwise" needs
 * no step to be named; a branch that no longer exists keeps its id.
 */
export function runBranchName(step: WorkflowTraceStep, names: RunNames): string | null {
  const branch = typeof step.detail.branch === 'string' ? step.detail.branch : step.output;
  if (!branch) return null;
  if (branch === 'else') return OTHERWISE_LABEL;
  const node = names.definition ? findWorkflowNode(names.definition, step.nodeId) : undefined;
  return portLabel(node, branch);
}

/** The route a Model step used in a run. */
export function runStepRoute(step: WorkflowTraceStep, names: RunNames): string {
  const { tier } = step.detail;
  return runRouteName(typeof tier === 'string' ? tier : null, names);
}
