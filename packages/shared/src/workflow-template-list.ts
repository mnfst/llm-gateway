import type { WorkflowDefinition } from './workflow';
import {
  createMaskingWorkflow,
  createPrivacyWorkflow,
  createSecretBlockWorkflow,
  createTopicBlockWorkflow,
} from './workflow-templates';
import {
  createDecisionWorkflow,
  createInjectionWorkflow,
  createPolicyWorkflow,
} from './workflow-templates-market';

export const WORKFLOW_TEMPLATE_IDS = [
  'masking',
  'secrets',
  'policy',
  'injection',
  'decision',
  'topic',
  'privacy',
] as const;
export type WorkflowTemplateId = (typeof WORKFLOW_TEMPLATE_IDS)[number];

export interface WorkflowTemplate {
  id: WorkflowTemplateId;
  name: string;
  description: string;
}

export const WORKFLOW_TEMPLATES: readonly WorkflowTemplate[] = [
  {
    id: 'masking',
    name: 'Mask personal data',
    description:
      'Emails, phone numbers, cards and bank accounts are replaced before the request leaves, and put back in the answer.',
  },
  {
    id: 'secrets',
    name: 'Block secrets',
    description: 'A request that carries an API key, a token or a card number is refused.',
  },
  {
    id: 'policy',
    name: 'Denied topics',
    description:
      'A guardrail checks each request against your policy, and the answer too. What breaks it gets a fixed answer.',
  },
  {
    id: 'injection',
    name: 'Prompt injection',
    description: 'A guardrail stops requests that try to override the instructions of your app.',
  },
  {
    id: 'decision',
    name: 'Allow, review or block',
    description:
      'A decision model rates each request. A clear yes is blocked, a doubt goes to review, the rest goes to the model.',
  },
  {
    id: 'topic',
    name: 'Refuse a topic',
    description: 'A model checks each request against your policy. A match gets a fixed answer.',
  },
  {
    id: 'privacy',
    name: 'Private conversations',
    description: 'A model spots sensitive conversations and sends them to a model you trust.',
  },
];

/** A fresh copy of a template. The model steps follow the key's routing until one is chosen. */
export function createWorkflowFromTemplate(id: WorkflowTemplateId): WorkflowDefinition {
  if (id === 'masking') return createMaskingWorkflow();
  if (id === 'secrets') return createSecretBlockWorkflow();
  if (id === 'policy') return createPolicyWorkflow();
  if (id === 'injection') return createInjectionWorkflow();
  if (id === 'decision') return createDecisionWorkflow();
  if (id === 'topic') return createTopicBlockWorkflow(null);
  return createPrivacyWorkflow({ standard: null, private: null, classifier: null });
}
