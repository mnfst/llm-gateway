import { GUARDRAIL_PROVIDER_BY_ID } from './guardrails';
import {
  WORKFLOW_BOTH_PHASES_NODE_TYPES,
  WORKFLOW_CONDITION_ELSE,
  WORKFLOW_ENDS_ON_RESPONSE,
  WORKFLOW_RESPONSE_NODE_TYPES,
  findWorkflowNode,
  workflowPorts,
  workflowReach,
  type WorkflowConditionNode,
  type WorkflowDecisionNode,
  type WorkflowDefinition,
  type WorkflowGuardNode,
  type WorkflowNode,
} from './workflow';
import type { WorkflowIssue, WorkflowIssueCode } from './workflow-run';
import { WORKFLOW_NODE_LABELS } from './workflow-templates';

function nodeName(node: WorkflowNode): string {
  return node.label || WORKFLOW_NODE_LABELS[node.type];
}

/** How a branch is called on the canvas. */
function portName(node: WorkflowNode, port: string): string {
  if (node.type !== 'condition') return port;
  if (port === WORKFLOW_CONDITION_ELSE) return 'otherwise';
  return node.rules.find((rule) => rule.id === port)?.label || port;
}

type Report = (code: WorkflowIssueCode, message: string) => void;

function guardIssues(node: WorkflowGuardNode, afterModel: boolean, report: Report): void {
  if (!node.guardrail) report('missing_guardrail', 'choose the guardrail that checks');
  const verdictOnly =
    node.guardrail !== null &&
    GUARDRAIL_PROVIDER_BY_ID[node.guardrail.provider].returns === 'verdict';
  if (node.action !== 'block' && verdictOnly) {
    report('unsupported_action', 'this guardrail gives a verdict, so it can only block');
  } else if (node.action !== 'block' && afterModel) {
    report('unsupported_action', 'after the model, a guardrail can only block');
  }
  if (node.action === 'block' && node.message === '') {
    report('missing_message', 'write the answer sent when a request is stopped');
  }
}

function decisionIssues(node: WorkflowDecisionNode, afterModel: boolean, report: Report): void {
  if (!node.decision) report('missing_decision', 'choose the decision model that answers');
  if (node.instructions === '') report('missing_question', 'write the question to ask');
  if (node.kind === 'choice' && node.choices.length < 2) {
    report('missing_choices', 'give at least two options to choose from');
  }
  if (afterModel !== (node.place === 'response')) {
    report('misplaced', 'add this step again where you want it: it was set up for the other side');
  } else if (afterModel && node.kind !== 'predicate') {
    report('unsupported_action', 'after the model, a decision is a yes or no question');
  }
  if (afterModel && (node.message === '' || node.reviewMessage === '')) {
    report('missing_message', 'write the answers sent when the answer is stopped or held');
  }
}

function conditionIssues(node: WorkflowConditionNode, report: Report): void {
  if (node.rules.length === 0) report('missing_key', 'add a branch');
  for (const rule of node.rules) {
    const branch = rule.label ? `branch "${rule.label}": ` : '';
    if (rule.key === '') report('missing_key', `${branch}choose which ${rule.source} to check`);
    if (rule.operator !== 'exists' && rule.value === '') {
      report('missing_value', `${branch}enter the value to compare with`);
    }
  }
}

function configIssues(node: WorkflowNode, afterModel: boolean, report: Report): void {
  if (node.type === 'condition') {
    conditionIssues(node, report);
  } else if (node.type === 'guard') {
    guardIssues(node, afterModel, report);
  } else if (node.type === 'decision') {
    decisionIssues(node, afterModel, report);
  } else if (node.type === 'inference') {
    if (node.source === 'tier' && !node.tier) report('missing_model', 'choose its route');
  } else if (node.type === 'block') {
    if (node.message === '') report('missing_message', 'write the answer to send');
  }
}

/** Everything that must be fixed before the workflow can be saved: a saved workflow runs. */
export function workflowIssues(definition: WorkflowDefinition): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];
  const reach = workflowReach(definition);
  for (const node of definition.nodes) {
    const add = (port: string | null, code: WorkflowIssueCode, message: string): void => {
      issues.push({ nodeId: node.id, port, code, message: `${nodeName(node)}: ${message}` });
    };
    const afterModel = reach.after.has(node.id);
    configIssues(node, afterModel, (code, message) => add(null, code, message));

    const answerOnly = WORKFLOW_RESPONSE_NODE_TYPES.includes(node.type);
    const bothPhases = WORKFLOW_BOTH_PHASES_NODE_TYPES.includes(node.type);
    if (answerOnly && (!afterModel || reach.before.has(node.id))) {
      add(null, 'misplaced', 'this step works on the answer, place it after a model');
    } else if (!answerOnly && !bothPhases && afterModel) {
      add(null, 'misplaced', 'this step works on the request, place it before the model');
    } else if (bothPhases && afterModel && reach.before.has(node.id)) {
      add(null, 'misplaced', 'place this step before the model or after it, not on both paths');
    }

    // After a model, nothing has to follow a step: the answer goes to the caller.
    if (WORKFLOW_ENDS_ON_RESPONSE.includes(node.type) || (bothPhases && afterModel)) continue;
    const ports = workflowPorts(node);
    for (const port of ports) {
      if (node.outputs[port]) continue;
      const branch =
        ports.length === 1 ? 'add a step after it' : `connect the "${portName(node, port)}" branch`;
      add(port, 'dangling_output', branch);
    }
  }
  return issues;
}

/** Something worth a look that does not keep the workflow from running. */
export interface WorkflowWarning {
  nodeId: string;
  code: 'mask_without_restore';
  message: string;
}

/** The models a request can reach from a step, each one once. */
function modelsAfter(definition: WorkflowDefinition, from: WorkflowNode): WorkflowNode[] {
  const seen = new Set<string>();
  const models: WorkflowNode[] = [];
  const visit = (node: WorkflowNode | undefined): void => {
    if (!node || seen.has(node.id)) return;
    seen.add(node.id);
    if (node.type === 'inference') {
      models.push(node);
      return;
    }
    for (const target of Object.values(node.outputs)) visit(findWorkflowNode(definition, target));
  };
  visit(from);
  return models;
}

/** True when a Restore step runs on the answer of this model. */
function restoresAnswer(definition: WorkflowDefinition, model: WorkflowNode): boolean {
  const seen = new Set<string>();
  let next = findWorkflowNode(definition, model.outputs.next);
  while (next && !seen.has(next.id)) {
    if (next.type === 'restore') return true;
    seen.add(next.id);
    next = findWorkflowNode(definition, next.outputs.next);
  }
  return false;
}

/**
 * What a workflow can run with, but its owner may not want: a Guardrail step
 * that masks before a model whose answer no Restore step reads, so the caller
 * gets the placeholders back.
 */
export function workflowWarnings(definition: WorkflowDefinition): WorkflowWarning[] {
  const warnings: WorkflowWarning[] = [];
  const reach = workflowReach(definition);
  for (const node of definition.nodes) {
    if (node.type !== 'guard' || node.action !== 'mask' || reach.after.has(node.id)) continue;
    const unrestored = modelsAfter(definition, node).some(
      (model) => !restoresAnswer(definition, model),
    );
    if (!unrestored) continue;
    warnings.push({
      nodeId: node.id,
      code: 'mask_without_restore',
      message: `${nodeName(node)}: the answer keeps the placeholders, add a Restore data step after the model to put the values back`,
    });
  }
  return warnings;
}
