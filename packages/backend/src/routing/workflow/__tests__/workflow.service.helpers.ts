import {
  createConditionNode,
  createDecisionNode,
  createDefaultWorkflow,
  createMaskingWorkflow,
  type WorkflowDefinition,
  type WorkflowNode,
} from 'manifest-shared';
import type { Repository } from 'typeorm';
import { AgentWorkflow } from '../../../entities/agent-workflow.entity';
import type { GuardrailsService } from '../../../guardrails/guardrails.service';
import type { ModelDiscoveryService } from '../../../model-discovery/model-discovery.service';
import type { RoutingCacheService } from '../../routing-core/routing-cache.service';
import { WorkflowService } from '../workflow.service';

export const NOW = '2026-03-04T05:06:07.008Z';
/** The guardrail the account connected, which the mocked service lists. */
export const CONNECTION = { id: 'conn-1', provider: 'presidio' as const };
/** The masking template, its guardrail picked: a workflow that can be switched on. */
export const masking = (): WorkflowDefinition => {
  const template = createMaskingWorkflow();
  const guardrail = { ...CONNECTION, timeoutMs: 8000, onError: 'block' as const };
  const nodes = template.nodes.map((node) =>
    node.type === 'guard' ? { ...node, guardrail } : node,
  );
  return { ...template, nodes };
};
export const UNREADABLE =
  'Its saved steps can no longer be read. Open the Workflow tab of this key and save it again.';

/** Request, the given steps, model: the first step is the one the request goes to. */
export const through = (...steps: WorkflowNode[]): WorkflowDefinition => {
  const base = createDefaultWorkflow();
  const nodes = base.nodes.map((node) =>
    node.type === 'start' ? { ...node, outputs: { next: steps[0].id } } : node,
  );
  return { ...base, nodes: [...nodes, ...steps] };
};
/** One thing to fix: the If step does not say what it checks. */
export const oneIssue = through({
  ...createConditionNode('if'),
  operator: 'exists',
  outputs: { true: 'model', false: 'model' },
});
/** Two things to fix: the Decision step has no model, and its "yes" branch goes nowhere. */
export const twoIssues = through({
  ...createDecisionNode('check'),
  instructions: 'Is it risky?',
  outputs: { yes: null, unsure: 'model', no: 'model' },
});
export const rowOf = (over: Partial<AgentWorkflow>): AgentWorkflow =>
  Object.assign(new AgentWorkflow(), {
    agent_id: 'agent-1',
    tenant_id: 'tenant-1',
    enabled: false,
    definition: masking(),
    created_at: '2026-01-01 00:00:00.000',
    updated_at: '2026-01-02 03:04:05.006',
    ...over,
  });

/** A WorkflowService on mocks: no row, no discovered model, one connected guardrail. */
export function workflowServiceOnMocks() {
  const findOne = jest.fn().mockResolvedValue(null);
  /** The upsert: it answers the row it wrote, or nothing when its guard refused. */
  const upsert = jest.fn().mockResolvedValue([{ agent_id: 'agent-1' }]);
  const invalidateAgent = jest.fn();
  const getModelsForAgent = jest.fn().mockResolvedValue([]);
  const list = jest.fn().mockResolvedValue([CONNECTION]);
  const listeners: ((agentId: string) => void)[] = [];
  const addInvalidationListener = (listener: (agentId: string) => void) => listeners.push(listener);
  const service = new WorkflowService(
    { findOne, query: upsert } as unknown as Repository<AgentWorkflow>,
    { addInvalidationListener, invalidateAgent } as unknown as RoutingCacheService,
    { getModelsForAgent } as unknown as ModelDiscoveryService,
    { list } as unknown as GuardrailsService,
  );
  /** What the routing cache does on every routing write of a key. */
  const dropCached = (agentId: string) => listeners.forEach((listener) => listener(agentId));
  return { service, findOne, upsert, invalidateAgent, getModelsForAgent, list, dropCached };
}
