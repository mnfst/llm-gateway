import type { WorkflowDefinition, WorkflowGuardNode } from './workflow';
import {
  createBlockNode,
  createDecisionNode,
  createGuardNode,
  createInferenceNode,
  startNode,
  workflow,
} from './workflow-templates';

/**
 * Templates built on the services of the market. Their guardrail and decision
 * steps start without a service: the editor asks to pick one of the account's.
 */

/** A Guardrail step that blocks, waiting for the guardrail that will do the check. */
function blockingGuard(id: string, label: string, message: string): WorkflowGuardNode {
  return { ...createGuardNode(id), label, action: 'block', message };
}

/** Denied topics: the request is checked against the policy, and so is the answer. */
export function createPolicyWorkflow(): WorkflowDefinition {
  const request = blockingGuard(
    'policy',
    'Denied topics',
    'This request is outside what this assistant can help with.',
  );
  const answer = blockingGuard(
    'answer-policy',
    'Check the answer',
    'This answer was held back: it goes against a policy.',
  );
  return workflow([
    startNode(request.id),
    { ...request, outputs: { next: 'model' } },
    { ...createInferenceNode('model', null), outputs: { next: answer.id } },
    answer,
  ]);
}

/** Prompt injection: a request that tries to override the instructions is refused. */
export function createInjectionWorkflow(): WorkflowDefinition {
  const guard = blockingGuard(
    'injection',
    'Prompt injection',
    'This request was stopped: it looks like an attempt to override the instructions.',
  );
  return workflow([
    startNode(guard.id),
    { ...guard, outputs: { next: 'model' } },
    createInferenceNode('model', null),
  ]);
}

/** Allow, review or block: a decision model rates the request, and each verdict has its path. */
export function createDecisionWorkflow(): WorkflowDefinition {
  const decision = {
    ...createDecisionNode('risk'),
    label: 'Risky request?',
    instructions:
      'Does this request ask the assistant to do something harmful, or something outside its job?',
    outputs: { yes: 'blocked', unsure: 'review', no: 'model' },
  };
  return workflow([
    startNode(decision.id),
    decision,
    {
      ...createBlockNode('blocked'),
      label: 'Refuse',
      message: 'This request is not allowed here.',
    },
    {
      ...createBlockNode('review'),
      label: 'Review',
      message: 'This request needs a review by a person before it can be answered.',
    },
    createInferenceNode('model', null),
  ]);
}
