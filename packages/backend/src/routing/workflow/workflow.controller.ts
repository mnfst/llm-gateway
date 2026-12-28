import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import type {
  WorkflowDefinition,
  WorkflowRunRecord,
  WorkflowState,
  WorkflowTestInput,
  WorkflowTestResult,
} from 'manifest-shared';
import { TenantCtx, TenantContext } from '../../common/decorators/tenant-context.decorator';
import type { Agent } from '../../entities/agent.entity';
import { ResolveAgentService } from '../routing-core/resolve-agent.service';
import { WorkflowRuntimeService } from '../proxy/workflow-runtime.service';
import { WorkflowService } from './workflow.service';
import { WorkflowRunService } from './workflow-run.service';

interface SaveWorkflowBody {
  definition?: unknown;
  enabled?: boolean;
}

const TEST_MESSAGE_MAX_CHARS = 8_000;

/** Text entries only: anything else in a test payload is ignored. */
function textEntries(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  );
  return Object.fromEntries(entries);
}

/** Request workflow of a key: the canvas the dashboard edits (proof of concept). */
@Controller('api/v1')
export class WorkflowController {
  constructor(
    private readonly workflowService: WorkflowService,
    private readonly runService: WorkflowRunService,
    private readonly runtime: WorkflowRuntimeService,
    private readonly resolveAgentService: ResolveAgentService,
  ) {}

  @Get('routing/:agentName/workflow')
  async get(
    @TenantCtx() ctx: TenantContext,
    @Param('agentName') agentName: string,
  ): Promise<WorkflowState> {
    const agent = await this.resolveAgentService.resolve(ctx.tenantId, agentName);
    return this.workflowService.getState(agent.id, agent.tenant_id);
  }

  @Put('routing/:agentName/workflow')
  async save(
    @TenantCtx() ctx: TenantContext,
    @Param('agentName') agentName: string,
    @Body() body: SaveWorkflowBody,
  ): Promise<WorkflowState> {
    const enabled = body?.enabled;
    if (enabled !== undefined && typeof enabled !== 'boolean') {
      throw new BadRequestException('enabled must be true or false');
    }
    const agent = await this.resolveAgentService.resolve(ctx.tenantId, agentName);
    return this.workflowService.save(agent.id, agent.tenant_id, body?.definition, enabled);
  }

  /**
   * Runs the steps before the model on a sample message. Steps that ask a
   * model (AI check, detection) call it for real; the model step does not.
   */
  @Post('routing/:agentName/workflow/test')
  @HttpCode(200)
  async test(
    @TenantCtx() ctx: TenantContext,
    @Param('agentName') agentName: string,
    @Body() body: WorkflowTestInput,
  ): Promise<WorkflowTestResult> {
    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    if (message === '') throw new BadRequestException('Enter a message to test the workflow with');
    if (message.length > TEST_MESSAGE_MAX_CHARS) {
      throw new BadRequestException(
        `A test message holds at most ${TEST_MESSAGE_MAX_CHARS} characters`,
      );
    }
    const agent = await this.resolveAgentService.resolve(ctx.tenantId, agentName);
    const definition = await this.testDefinition(agent, body.definition);
    return this.runtime.test(
      definition,
      { agentId: agent.id, tenantId: agent.tenant_id },
      message,
      { metadata: textEntries(body.metadata), headers: textEntries(body.headers) },
    );
  }

  @Get('routing/:agentName/workflow/runs')
  async runs(
    @TenantCtx() ctx: TenantContext,
    @Param('agentName') agentName: string,
    @Query('limit') limit?: string,
  ): Promise<WorkflowRunRecord[]> {
    const agent = await this.resolveAgentService.resolve(ctx.tenantId, agentName);
    return this.runService.list(agent.id, limit === undefined ? undefined : Number(limit));
  }

  /** The steps one request went through, for its details panel. */
  @Get('workflow-runs/by-request/:requestId')
  async runOfRequest(
    @TenantCtx() ctx: TenantContext,
    @Param('requestId') requestId: string,
  ): Promise<{ run: WorkflowRunRecord | null }> {
    if (!ctx.tenantId) return { run: null };
    return { run: await this.runService.findByRequest(ctx.tenantId, requestId) };
  }

  /** A draft sent with the test, else the stored workflow. */
  private async testDefinition(agent: Agent, draft: unknown): Promise<WorkflowDefinition> {
    if (draft !== undefined && draft !== null) {
      return this.workflowService.prepare(agent.id, agent.tenant_id, draft);
    }
    const stored = await this.workflowService.getStored(agent.id, agent.tenant_id);
    if (!stored) throw new BadRequestException('Save the workflow, or send one with the test');
    return stored;
  }
}
