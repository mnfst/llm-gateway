import { GuardrailsService } from '../../guardrails/guardrails.service';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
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

/** Storage of the workflow of each key, and the one the proxy runs. */
/** A workflow that is switched on: the steps to run, or why they cannot run. */
export type ActiveWorkflow = { definition: WorkflowDefinition } | { problem: string };

const UNREADABLE_WORKFLOW =
  'Its saved steps can no longer be read. Open the Workflow tab of this key and save it again.';

@Injectable()
export class WorkflowService {
  private readonly logger = new Logger(WorkflowService.name);
  /** Per agent: the workflow its requests go through, or null when it has none. */
  private readonly active = new TtlCache<string, { workflow: ActiveWorkflow | null }>({
    maxSize: ACTIVE_CACHE_MAX_AGENTS,
    ttlMs: ACTIVE_CACHE_TTL_MS,
  });

  constructor(
    @InjectRepository(AgentWorkflow)
    private readonly repo: Repository<AgentWorkflow>,
    private readonly routingCache: RoutingCacheService,
    private readonly discoveryService: ModelDiscoveryService,
    private readonly guardrails: GuardrailsService,
  ) {
    // Every routing write funnels through invalidateAgent(), on this instance
    // and (through the invalidation feed) on the others.
    this.routingCache.addInvalidationListener((agentId) => this.active.delete(agentId));
  }

  async getState(agentId: string, tenantId: string): Promise<WorkflowState> {
    const row = await this.repo.findOne({ where: { agent_id: agentId, tenant_id: tenantId } });
    const stored = row ? this.storedDefinition(row) : null;
    if (!row || !stored) {
      // A key that never saved a workflow has the plainest one: request, model, response.
      const definition = createDefaultWorkflow();
      return { enabled: false, saved: false, definition, issues: [], updated_at: null };
    }
    return {
      enabled: row.enabled,
      saved: true,
      definition: stored,
      issues: workflowIssues(stored),
      updated_at: storedTimestampToIso(row.updated_at),
    };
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

  /**
   * Checks that every guardrail a step names is still connected to the
   * account, and stamps the provider the connection really has.
   */
  private async withGuardrails(
    tenantId: string,
    definition: WorkflowDefinition,
  ): Promise<WorkflowDefinition> {
    const uses = definition.nodes.some((node) => node.type === 'guard' && node.guardrail);
    if (!uses) return definition;
    const connections = await this.guardrails.list(tenantId);
    const nodes = definition.nodes.map((node) => {
      if (node.type !== 'guard' || !node.guardrail) return node;
      const connection = connections.find((entry) => entry.id === node.guardrail?.id);
      if (!connection) {
        const name = node.label || 'Guardrail';
        throw new BadRequestException(
          `${name}: this guardrail is no longer connected. Choose another one.`,
        );
      }
      return { ...node, guardrail: { ...node.guardrail, provider: connection.provider } };
    });
    return { ...definition, nodes };
  }

  async save(
    agentId: string,
    tenantId: string,
    raw: unknown,
    enabled?: boolean,
  ): Promise<WorkflowState> {
    const definition = await this.prepare(agentId, tenantId, raw);
    const existing = await this.repo.findOne({ where: { agent_id: agentId, tenant_id: tenantId } });
    const nextEnabled = enabled ?? existing?.enabled ?? false;
    const issues = workflowIssues(definition);
    if (nextEnabled && issues.length > 0) throw new BadRequestException(activationMessage(issues));

    const now = new Date().toISOString();
    const row =
      existing ??
      Object.assign(new AgentWorkflow(), {
        agent_id: agentId,
        tenant_id: tenantId,
        created_at: now,
      });
    row.enabled = nextEnabled;
    row.definition = definition;
    row.updated_at = now;
    await this.repo.save(row);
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
    const row = await this.repo.findOne({ where: { agent_id: agentId } });
    const workflow = row?.enabled ? this.runnableWorkflow(row) : null;
    this.active.set(agentId, { workflow });
    return workflow;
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
