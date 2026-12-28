import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import type { WorkflowRunRecord, WorkflowRunResult } from 'manifest-shared';
import { WorkflowRun } from '../../entities/workflow-run.entity';

/** Newest runs kept per agent; older ones are deleted as new ones arrive. */
export const WORKFLOW_RUNS_KEPT = 5000;
export const WORKFLOW_RUNS_LIST_MAX = 50;
export const WORKFLOW_RUNS_LIST_DEFAULT = 20;

/** Stored as UTC wall-clock, so read it back as text and label it UTC. */
const CREATED_AT_ISO = `to_char(run.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/**
 * Rolling history of the path each request took through a key's workflow.
 * A run holds counts and verdicts, never the text of a message or a value a
 * guardrail found in it.
 */
@Injectable()
export class WorkflowRunService {
  private readonly logger = new Logger(WorkflowRunService.name);

  constructor(
    @InjectRepository(WorkflowRun)
    private readonly repo: Repository<WorkflowRun>,
  ) {}

  /** Best effort: a failed write must never fail the request being served. */
  async record(
    tenantId: string,
    agentId: string,
    requestId: string | null | undefined,
    result: WorkflowRunResult,
  ): Promise<void> {
    try {
      await this.repo.insert({
        id: randomUUID(),
        tenant_id: tenantId,
        agent_id: agentId,
        request_id: requestId ?? null,
        result,
        created_at: new Date().toISOString(),
      });
      await this.prune(agentId);
    } catch (error) {
      this.logger.warn(`Failed to record workflow run for agent=${agentId}: ${error}`);
    }
  }

  async list(agentId: string, limit?: number): Promise<WorkflowRunRecord[]> {
    const requested = Number.isFinite(limit) ? Math.floor(limit as number) : 0;
    const take = Math.min(
      WORKFLOW_RUNS_LIST_MAX,
      requested > 0 ? requested : WORKFLOW_RUNS_LIST_DEFAULT,
    );
    return this.select()
      .where('run.agent_id = :agentId', { agentId })
      .orderBy('run.created_at', 'DESC')
      .limit(take)
      .getRawMany<WorkflowRunRecord>();
  }

  /** The steps one request went through; null when no workflow ran for it. */
  async findByRequest(tenantId: string, requestId: string): Promise<WorkflowRunRecord | null> {
    const row = await this.select()
      .where('run.tenant_id = :tenantId', { tenantId })
      .andWhere('run.request_id = :requestId', { requestId })
      .limit(1)
      .getRawOne<WorkflowRunRecord>();
    return row ?? null;
  }

  private select() {
    return this.repo
      .createQueryBuilder('run')
      .select('run.id', 'id')
      .addSelect('run.request_id', 'request_id')
      .addSelect('run.result', 'result')
      .addSelect(CREATED_AT_ISO, 'created_at');
  }

  private async prune(agentId: string): Promise<void> {
    const stale = await this.repo.find({
      select: { id: true },
      where: { agent_id: agentId },
      order: { created_at: 'DESC' },
      skip: WORKFLOW_RUNS_KEPT,
      take: WORKFLOW_RUNS_LIST_MAX,
    });
    if (stale.length > 0) await this.repo.delete(stale.map((run) => run.id));
  }
}
