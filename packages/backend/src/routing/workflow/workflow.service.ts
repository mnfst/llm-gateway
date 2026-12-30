import { GuardrailsService } from '../../guardrails/guardrails.service';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  createDefaultWorkflow,
  createTierWorkflow,
  parseWorkflowDefinition,
  workflowIssues,
  workflowTierIds,
  type WorkflowDefinition,
  type WorkflowIssue,
  type WorkflowState,
} from 'manifest-shared';
import { AgentWorkflow } from '../../entities/agent-workflow.entity';
import { HeaderTier } from '../../entities/header-tier.entity';
import { TtlCache } from '../../common/utils/ttl-cache';
import { RoutingCacheService } from '../routing-core/routing-cache.service';
import { connectionIssues, withConnections, workflowUsesConnections } from './workflow-connections';
import { assertNotChanged, storedTimestampToIso, upsertWorkflow } from './workflow-store';
import {
  assertKnownTiers,
  findTiers,
  lockWorkflow,
  syncTiers,
  tierIssues,
  tierRef,
} from './workflow-tier-sync';

const ACTIVE_CACHE_TTL_MS = 120_000;
const ACTIVE_CACHE_MAX_AGENTS = 5_000;

export { WORKFLOW_CHANGED, storedTimestampToIso } from './workflow-store';

function saveMessage(issues: WorkflowIssue[]): string {
  const more = issues.length > 1 ? ` (and ${issues.length - 1} more)` : '';
  return `Fix this before saving: ${issues[0].message}${more}.`;
}

/** A saved workflow: the steps to run, or why they cannot run. */
export type ActiveWorkflow = { definition: WorkflowDefinition } | { problem: string };

const UNREADABLE_WORKFLOW =
  'Its saved steps can no longer be read. Open the Routing tab of this key and save it again.';

/** Storage of the workflow of each key, and the one the proxy runs. */
@Injectable()
export class WorkflowService {
  private readonly logger = new Logger(WorkflowService.name);
  /** Per agent: the saved workflow its requests go through, or null when it has none. */
  private readonly active = new TtlCache<string, { workflow: ActiveWorkflow | null }>({
    maxSize: ACTIVE_CACHE_MAX_AGENTS,
    ttlMs: ACTIVE_CACHE_TTL_MS,
  });
  /**
   * Per agent: the read of its row that is under way. Concurrent requests
   * share it, and an invalidation takes it away, which is how a read that
   * started before a write knows not to cache what it found.
   */
  private readonly reading = new Map<string, Promise<ActiveWorkflow | null>>();

  constructor(
    @InjectRepository(AgentWorkflow)
    private readonly repo: Repository<AgentWorkflow>,
    @InjectRepository(HeaderTier)
    private readonly tiers: Repository<HeaderTier>,
    private readonly routingCache: RoutingCacheService,
    private readonly guardrails: GuardrailsService,
  ) {
    // Every routing write funnels through invalidateAgent(), on this instance
    // and (through the invalidation feed) on the others.
    this.routingCache.addInvalidationListener((agentId) => {
      this.active.delete(agentId);
      this.reading.delete(agentId);
    });
  }

  async getState(agentId: string, tenantId: string): Promise<WorkflowState> {
    const row = await this.repo.findOne({ where: { agent_id: agentId, tenant_id: tenantId } });
    if (!row) {
      const definition = await this.workedOut(agentId);
      return { saved: false, definition, issues: [], updated_at: null };
    }
    const stored = this.storedDefinition(row);
    const updated_at = storedTimestampToIso(row.updated_at);
    if (!stored) {
      // The proxy stops every request of a key whose workflow is unreadable:
      // say so, and give the default to start again from.
      const definition = createDefaultWorkflow();
      return { saved: true, definition, issues: [], updated_at, problem: UNREADABLE_WORKFLOW };
    }
    const issues = [
      ...workflowIssues(stored),
      ...(await this.goneConnections(tenantId, stored)),
      ...(await this.goneTiers(agentId, stored)),
    ];
    return { saved: true, definition: stored, issues, updated_at };
  }

  /**
   * The workflow of a key that never saved one, worked out from its routing:
   * its default route, behind one branch per custom tier that is switched on,
   * in the order the tiers are checked. Nothing runs it: such a key is served
   * by its routing, which does the same.
   */
  private async workedOut(agentId: string): Promise<WorkflowDefinition> {
    const tiers = await this.tiers.find({
      where: { agent_id: agentId },
      order: { sort_order: 'ASC' },
    });
    const enabled = tiers.filter((tier) => tier.enabled);
    const definition = createTierWorkflow(enabled.map(tierRef));
    const placed = new Set(workflowTierIds(definition));
    const left = enabled.filter((tier) => !placed.has(tier.id)).length;
    if (left > 0) {
      // A workflow holds a limited number of steps. The key is still served by
      // its routing, which checks every tier; only this picture is short.
      this.logger.warn(
        `Worked-out workflow of agent=${agentId} leaves out ${left} of ${enabled.length} custom tiers`,
      );
    }
    return definition;
  }

  /** The model steps whose custom tier was removed from under the saved workflow. */
  private async goneTiers(agentId: string, definition: WorkflowDefinition) {
    if (workflowTierIds(definition).length === 0) return [];
    return tierIssues(definition, await this.tiers.find({ where: { agent_id: agentId } }));
  }

  /** The steps whose guardrail or decision model was removed from under the saved workflow. */
  private async goneConnections(
    tenantId: string,
    definition: WorkflowDefinition,
  ): Promise<WorkflowIssue[]> {
    if (!workflowUsesConnections(definition)) return [];
    return connectionIssues(definition, await this.guardrails.list(tenantId));
  }

  /** Parses a draft and checks the services its steps name, as a saved workflow would be. */
  async prepare(_agentId: string, tenantId: string, raw: unknown): Promise<WorkflowDefinition> {
    const parsed = parseWorkflowDefinition(raw);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    return this.withGuardrails(tenantId, parsed.definition);
  }

  /** Checks the guardrails and decision models the steps name against the account's. */
  private async withGuardrails(
    tenantId: string,
    definition: WorkflowDefinition,
  ): Promise<WorkflowDefinition> {
    if (!workflowUsesConnections(definition)) return definition;
    return withConnections(definition, await this.guardrails.list(tenantId));
  }

  /**
   * Saves the workflow of a key: from then on its requests go through it.
   *
   * `loadedAt` is the `updated_at` the caller loaded (null: it saw no saved
   * workflow). When it is sent, a workflow someone else saved since is not
   * overwritten: the save is refused. Left out, the last save wins.
   */
  async save(
    agentId: string,
    tenantId: string,
    raw: unknown,
    loadedAt?: string | null,
  ): Promise<WorkflowState> {
    const definition = await this.prepare(agentId, tenantId, raw);
    const issues = workflowIssues(definition);
    const now = new Date().toISOString();
    const write = { agentId, tenantId, definition, now, loadedAt };
    await this.repo.manager.transaction(async (manager) => {
      await lockWorkflow(manager, agentId);
      // A stale draft is told so first: what is left to fix in it no longer matters.
      await assertNotChanged(manager, write);
      // A saved workflow runs: one with something to fix would stop every request.
      if (issues.length > 0) throw new BadRequestException(saveMessage(issues));
      const tiers = await findTiers(manager, agentId);
      assertKnownTiers(definition, tiers);
      await upsertWorkflow(manager, write);
      // The If steps decide from now on: the tier rows say the same.
      await syncTiers(manager, tiers, definition);
    });
    this.routingCache.invalidateAgent(agentId);
    return { saved: true, definition, issues: [], updated_at: now };
  }

  /**
   * Deletes the saved workflow: the key is served by its routing again, and
   * its custom tiers are matched by their header as before.
   */
  async reset(agentId: string, tenantId: string): Promise<WorkflowState> {
    await this.repo.delete({ agent_id: agentId, tenant_id: tenantId });
    this.routingCache.invalidateAgent(agentId);
    return this.getState(agentId, tenantId);
  }

  /** The saved workflow of an agent, or null when it has none or it cannot be read. */
  async getStored(agentId: string, tenantId: string): Promise<WorkflowDefinition | null> {
    const row = await this.repo.findOne({ where: { agent_id: agentId, tenant_id: tenantId } });
    return row ? this.storedDefinition(row) : null;
  }

  /**
   * The workflow this agent's requests go through right now, or null when it
   * has none saved. One that is saved but cannot run comes back as a
   * `problem`, so the proxy stops the request instead of skipping it.
   */
  async getActive(agentId: string): Promise<ActiveWorkflow | null> {
    const cached = this.active.get(agentId);
    if (cached) return cached.workflow;
    const shared = this.reading.get(agentId);
    if (shared) return shared;
    // A failed read is cached nowhere and reaches every request that shared it:
    // the proxy stops them rather than serve them without their workflow.
    const read: Promise<ActiveWorkflow | null> = this.readActive(agentId)
      .then((workflow) => {
        if (this.reading.get(agentId) === read) this.active.set(agentId, { workflow });
        return workflow;
      })
      .finally(() => {
        if (this.reading.get(agentId) === read) this.reading.delete(agentId);
      });
    this.reading.set(agentId, read);
    return read;
  }

  private async readActive(agentId: string): Promise<ActiveWorkflow | null> {
    const row = await this.repo.findOne({ where: { agent_id: agentId } });
    return row ? this.runnableWorkflow(row) : null;
  }

  private storedDefinition(row: AgentWorkflow): WorkflowDefinition | null {
    const parsed = parseWorkflowDefinition(row.definition);
    if (parsed.ok) return parsed.definition;
    this.logger.warn(`Stored workflow of agent=${row.agent_id} is unreadable: ${parsed.error}`);
    return null;
  }

  private runnableWorkflow(row: AgentWorkflow): ActiveWorkflow {
    const definition = this.storedDefinition(row);
    if (!definition) return { problem: UNREADABLE_WORKFLOW };
    const issues = workflowIssues(definition);
    if (issues.length === 0) return { definition };
    this.logger.warn(
      `Workflow of agent=${row.agent_id} is incomplete (${issues[0].message}); ` +
        `its requests are stopped`,
    );
    return { problem: issues[0].message };
  }
}
