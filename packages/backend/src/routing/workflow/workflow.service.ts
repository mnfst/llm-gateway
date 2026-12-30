import { GuardrailsService } from '../../guardrails/guardrails.service';
import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  createDefaultWorkflow,
  parseWorkflowDefinition,
  workflowIssues,
  type WorkflowDefinition,
  type WorkflowIssue,
  type WorkflowState,
} from 'manifest-shared';
import { AgentWorkflow } from '../../entities/agent-workflow.entity';
import { TtlCache } from '../../common/utils/ttl-cache';
import { ModelDiscoveryService } from '../../model-discovery/model-discovery.service';
import { RoutingCacheService } from '../routing-core/routing-cache.service';
import { connectionIssues, withConnections, workflowUsesConnections } from './workflow-connections';
import { canonicalizeWorkflowRoutes, workflowHasRoutes } from './workflow-routes';

const ACTIVE_CACHE_TTL_MS = 120_000;
const ACTIVE_CACHE_MAX_AGENTS = 5_000;

/**
 * Timestamps are stored as UTC wall-clock in `timestamp without time zone`
 * columns, and the pg driver reads them back as local time. Undo that shift so
 * the API always returns the real instant, whatever the server's timezone.
 */
export function storedTimestampToIso(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString();
  }
  const normalized = value.replace(' ', 'T');
  const date = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function activationMessage(issues: WorkflowIssue[]): string {
  const more = issues.length > 1 ? ` (and ${issues.length - 1} more)` : '';
  return `Fix this before switching the workflow on: ${issues[0].message}${more}.`;
}

/** A workflow that is switched on: the steps to run, or why they cannot run. */
export type ActiveWorkflow = { definition: WorkflowDefinition } | { problem: string };

const UNREADABLE_WORKFLOW =
  'Its saved steps can no longer be read. Open the Workflow tab of this key and save it again.';

export const WORKFLOW_CHANGED =
  'This workflow was changed since you opened it. Reload it and apply your changes again.';

/**
 * One statement, so two first saves of a key never meet on its primary key.
 * $6 says whether the caller sent the `updated_at` it loaded ($7): the row is
 * then written only if it still carries it. A row someone else saved in
 * between, and a row of another tenant, are left alone and nothing comes back.
 */
const UPSERT_SQL = `
  INSERT INTO "agent_workflows"
    ("agent_id", "tenant_id", "enabled", "definition", "created_at", "updated_at")
  VALUES ($1, $2, $3, $4::jsonb, $5::timestamp, $5::timestamp)
  ON CONFLICT ("agent_id") DO UPDATE SET
    "enabled" = EXCLUDED."enabled",
    "definition" = EXCLUDED."definition",
    "updated_at" = EXCLUDED."updated_at"
  WHERE "agent_workflows"."tenant_id" = EXCLUDED."tenant_id"
    AND (NOT $6::boolean
      OR date_trunc('milliseconds', "agent_workflows"."updated_at") = $7::timestamp)
  RETURNING "agent_id"
`;

/** Storage of the workflow of each key, and the one the proxy runs. */
@Injectable()
export class WorkflowService {
  private readonly logger = new Logger(WorkflowService.name);
  /** Per agent: the workflow its requests go through, or null when it has none. */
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
    private readonly routingCache: RoutingCacheService,
    private readonly discoveryService: ModelDiscoveryService,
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
      // A key that never saved a workflow has the plainest one: request, model, response.
      const definition = createDefaultWorkflow();
      return { enabled: false, saved: false, definition, issues: [], updated_at: null };
    }
    const stored = this.storedDefinition(row);
    const updated_at = storedTimestampToIso(row.updated_at);
    if (!stored) {
      // The proxy stops every request of a key whose workflow is on and unreadable:
      // say so, with the switch where it is, and give the default to start again from.
      return {
        enabled: row.enabled,
        saved: true,
        definition: createDefaultWorkflow(),
        issues: [],
        updated_at,
        problem: UNREADABLE_WORKFLOW,
      };
    }
    return {
      enabled: row.enabled,
      saved: true,
      definition: stored,
      issues: [...workflowIssues(stored), ...(await this.goneConnections(tenantId, stored))],
      updated_at,
    };
  }

  /** The steps whose guardrail or decision model was removed from under the saved workflow. */
  private async goneConnections(
    tenantId: string,
    definition: WorkflowDefinition,
  ): Promise<WorkflowIssue[]> {
    if (!workflowUsesConnections(definition)) return [];
    return connectionIssues(definition, await this.guardrails.list(tenantId));
  }

  /** Parses a draft and gives its steps the routes a saved workflow would carry. */
  async prepare(agentId: string, tenantId: string, raw: unknown): Promise<WorkflowDefinition> {
    const parsed = parseWorkflowDefinition(raw);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    const definition = await this.withGuardrails(tenantId, parsed.definition);
    if (!workflowHasRoutes(definition)) return definition;
    const models = await this.discoveryService.getModelsForAgent(tenantId, agentId);
    return canonicalizeWorkflowRoutes(definition, models);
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
   * `loadedAt` is the `updated_at` the caller loaded (null: it saw no saved
   * workflow). When it is sent, a workflow someone else saved since is not
   * overwritten: the save is refused. Left out, the last save wins.
   */
  async save(
    agentId: string,
    tenantId: string,
    raw: unknown,
    enabled?: boolean,
    loadedAt?: string | null,
  ): Promise<WorkflowState> {
    const definition = await this.prepare(agentId, tenantId, raw);
    const existing = await this.repo.findOne({ where: { agent_id: agentId, tenant_id: tenantId } });
    const guarded = loadedAt !== undefined;
    if (guarded && storedTimestampToIso(existing?.updated_at) !== loadedAt) {
      throw new ConflictException(WORKFLOW_CHANGED);
    }
    const nextEnabled = enabled ?? existing?.enabled ?? false;
    const issues = workflowIssues(definition);
    if (nextEnabled && issues.length > 0) throw new BadRequestException(activationMessage(issues));

    const now = new Date().toISOString();
    const written = await this.repo.query<unknown[]>(UPSERT_SQL, [
      agentId,
      tenantId,
      nextEnabled,
      JSON.stringify(definition),
      now,
      guarded,
      loadedAt ?? null,
    ]);
    // Someone saved between the read above and this write.
    if (written.length === 0) throw new ConflictException(WORKFLOW_CHANGED);
    this.routingCache.invalidateAgent(agentId);
    return { enabled: nextEnabled, saved: true, definition, issues, updated_at: now };
  }

  /** The stored workflow of an agent, whether or not it is switched on. */
  async getStored(agentId: string, tenantId: string): Promise<WorkflowDefinition | null> {
    const row = await this.repo.findOne({ where: { agent_id: agentId, tenant_id: tenantId } });
    return row ? this.storedDefinition(row) : null;
  }

  /**
   * The workflow this agent's requests go through right now, or null when it
   * has none switched on. One that is switched on but cannot run comes back
   * as a `problem`, so the proxy stops the request instead of skipping it.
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
    return row?.enabled ? this.runnableWorkflow(row) : null;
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
      `Workflow of agent=${row.agent_id} is switched on but incomplete (${issues[0].message}); ` +
        `its requests are stopped`,
    );
    return { problem: issues[0].message };
  }
}
