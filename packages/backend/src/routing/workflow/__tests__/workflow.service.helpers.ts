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
import { HeaderTier } from '../../../entities/header-tier.entity';
import type { GuardrailsService } from '../../../guardrails/guardrails.service';
import type { RoutingCacheService } from '../../routing-core/routing-cache.service';
import { WorkflowService } from '../workflow.service';

export const NOW = '2026-03-04T05:06:07.008Z';
/** The guardrail the account connected, which the mocked service lists. */
export const CONNECTION = { id: 'conn-1', provider: 'presidio' as const };
/** The masking template, its guardrail picked: a workflow that can be saved. */
export const masking = (): WorkflowDefinition => {
  const template = createMaskingWorkflow();
  const guardrail = { ...CONNECTION, timeoutMs: 8000, onError: 'block' as const };
  const nodes = template.nodes.map((node) =>
    node.type === 'guard' ? { ...node, guardrail } : node,
  );
  return { ...template, nodes };
};
export const UNREADABLE =
  'Its saved steps can no longer be read. Open the Routing tab of this key and save it again.';

/** Request, the given steps, model: the first step is the one the request goes to. */
export const through = (...steps: WorkflowNode[]): WorkflowDefinition => {
  const base = createDefaultWorkflow();
  const nodes = base.nodes.map((node) =>
    node.type === 'start' ? { ...node, outputs: { next: steps[0].id } } : node,
  );
  return { ...base, nodes: [...nodes, ...steps] };
};
/** One thing to fix: the branch of the If step does not say which header it checks. */
export const oneIssue = through({
  ...createConditionNode('if'),
  rules: [{ id: 'b1', label: '', source: 'header', key: '', operator: 'exists', value: '' }],
  outputs: { b1: 'model', else: 'model' },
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
    definition: masking(),
    created_at: '2026-01-01 00:00:00.000',
    updated_at: '2026-01-02 03:04:05.006',
    ...over,
  });

/** A custom tier of the key, as its row holds it. */
export const tierOf = (id: string, over: Partial<HeaderTier> = {}): HeaderTier =>
  Object.assign(new HeaderTier(), {
    id,
    tenant_id: 'tenant-1',
    agent_id: 'agent-1',
    name: id,
    header_key: 'x-manifest-tier',
    header_value: id,
    badge_color: 'indigo',
    sort_order: 0,
    enabled: true,
    override_route: null,
    fallback_routes: null,
    ...over,
  });

export const LOCK_SQL = 'SELECT pg_advisory_xact_lock(hashtext($1))';

/** A WorkflowService on mocks: no row, no custom tier, one connected guardrail. */
export function workflowServiceOnMocks() {
  const findOne = jest.fn().mockResolvedValue(null);
  /** The upsert: it answers the row it wrote, or nothing when its guard refused. */
  const upsert = jest.fn().mockResolvedValue([{ agent_id: 'agent-1' }]);
  const lock = jest.fn().mockResolvedValue([]);
  const remove = jest.fn().mockResolvedValue({ affected: 1 });
  /** The custom tiers of the key, and the writes that put them in step with a save. */
  const tierFind = jest.fn().mockResolvedValue([]);
  const tierUpdate = jest.fn().mockResolvedValue({ affected: 1 });
  const invalidateAgent = jest.fn();
  const list = jest.fn().mockResolvedValue([CONNECTION]);
  const listeners: ((agentId: string) => void)[] = [];
  const addInvalidationListener = (listener: (agentId: string) => void) => listeners.push(listener);
  /** What a save sees inside its transaction: the same tables, through the manager. */
  const manager = {
    query: (sql: string, params: unknown[]) => (sql === LOCK_SQL ? lock : upsert)(sql, params),
    getRepository: (entity: unknown) =>
      entity === AgentWorkflow ? { findOne } : { find: tierFind, update: tierUpdate },
  };
  const transaction = jest.fn((run: (m: typeof manager) => Promise<unknown>) => run(manager));
  const service = new WorkflowService(
    { findOne, delete: remove, manager: { transaction } } as unknown as Repository<AgentWorkflow>,
    { find: tierFind } as unknown as Repository<HeaderTier>,
    { addInvalidationListener, invalidateAgent } as unknown as RoutingCacheService,
    { list } as unknown as GuardrailsService,
  );
  /** What the routing cache does on every routing write of a key. */
  const dropCached = (agentId: string) => listeners.forEach((listener) => listener(agentId));
  return {
    service,
    findOne,
    upsert,
    lock,
    remove,
    tierFind,
    tierUpdate,
    transaction,
    invalidateAgent,
    list,
    dropCached,
  };
}
