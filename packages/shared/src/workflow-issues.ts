import { GUARDRAIL_PROVIDER_BY_ID } from './guardrails';
import {
  WORKFLOW_BOTH_PHASES_NODE_TYPES,
  WORKFLOW_ENDS_ON_RESPONSE,
  WORKFLOW_RESPONSE_NODE_TYPES,
  workflowPorts,
  workflowReach,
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

type Report = (code: WorkflowIssueCode, message: string) => void;

function builtInGuardIssues(node: WorkflowGuardNode, report: Report): void {
  const ai = node.ai;
  const findsSomething =
    node.detectors.length > 0 || node.terms.length > 0 || (ai !== null && ai.kinds.length > 0);
  if (!findsSomething)
    report('missing_detector', 'choose a guardrail, or what the patterns look for');
  if (ai && !ai.route) report('missing_model', 'choose the model that finds names');
}

function guardIssues(node: WorkflowGuardNode, afterModel: boolean, report: Report): void {
  if (!node.guardrail) builtInGuardIssues(node, report);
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

function configIssues(node: WorkflowNode, afterModel: boolean, report: Report): void {
  if (node.type === 'condition') {
    if (node.key === '') report('missing_key', `choose which ${node.source} to check`);
    if (node.operator !== 'exists' && node.value === '') {
      report('missing_value', 'enter the value to compare with');
    }
  } else if (node.type === 'classifier') {
    if (!node.route) report('missing_model', 'choose the model that answers');
    if (node.questions.length === 0) report('missing_question', 'write the question to ask');
  } else if (node.type === 'guard') {
    guardIssues(node, afterModel, report);
  } else if (node.type === 'decision') {
    decisionIssues(node, afterModel, report);
  } else if (node.type === 'inference') {
    if (node.source === 'model' && !node.route) report('missing_model', 'choose a model');
  } else if (node.type === 'block') {
    if (node.message === '') report('missing_message', 'write the answer to send');
  }
}

/** Everything that must be fixed before the workflow can be switched on. */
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
      const branch = ports.length === 1 ? 'add a step after it' : `connect the "${port}" branch`;
      add(port, 'dangling_output', branch);
    }
  }
  return issues;
}
