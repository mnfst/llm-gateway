import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type {
  WorkflowDefinition,
  WorkflowRunRecord,
  WorkflowState,
  WorkflowTestInput,
  WorkflowTestResult,
} from 'manifest-shared';
import { TenantCtx, TenantContext } from '../../common/decorators/tenant-context.decorator';
import type { Agent } from '../../entities/agent.entity';
import { SERVICE_TEST_THROTTLE, ServiceCallGate } from '../../guardrails/service-call-gate';
import { ResolveAgentService } from '../routing-core/resolve-agent.service';
import { WorkflowRuntimeService } from '../proxy/workflow-runtime.service';
import { WorkflowService } from './workflow.service';
import { WorkflowRunService } from './workflow-run.service';

/**
 * Plain shapes, not DTO classes: the global ValidationPipe leaves them alone.
 * The shared parser checks the workflow itself; the fields around it are
 * checked here. A body holds 1 MB at most (`API_BODY_LIMIT`).
 */
interface SaveWorkflowBody {
  definition?: unknown;
  /** The `updated_at` the caller loaded; null when it saw no saved workflow. */
  updated_at?: string | null;
}

const TEST_MESSAGE_MAX_CHARS = 8_000;

/** The body as an object, or a 400: a list, a text or nothing is not a request. */
function jsonObject<T extends object>(body: unknown): T {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('The request body must be a JSON object');
  }
  return body as T;
}

/** Text entries only: anything else in a test payload is ignored. */
function textEntries(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  );
  return Object.fromEntries(entries);
}

/** Request workflow of a key: the canvas of its Routing tab. */
@Controller('api/v1')
export class WorkflowController {
  constructor(
    private readonly workflowService: WorkflowService,
    private readonly runService: WorkflowRunService,
    private readonly runtime: WorkflowRuntimeService,
    private readonly resolveAgentService: ResolveAgentService,
    private readonly gate: ServiceCallGate,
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
    @Body() body: unknown,
  ): Promise<WorkflowState> {
    const { definition, updated_at: loadedAt } = jsonObject<SaveWorkflowBody>(body);
    if (loadedAt !== undefined && loadedAt !== null && typeof loadedAt !== 'string') {
      throw new BadRequestException('updated_at must be the date the workflow was loaded with');
    }
    const agent = await this.resolveAgentService.resolve(ctx.tenantId, agentName);
    return this.workflowService.save(agent.id, agent.tenant_id, definition, loadedAt);
  }

  /** Deletes the saved workflow: the key is served by its routing again. */
  @Delete('routing/:agentName/workflow')
  async reset(
    @TenantCtx() ctx: TenantContext,
    @Param('agentName') agentName: string,
  ): Promise<WorkflowState> {
    const agent = await this.resolveAgentService.resolve(ctx.tenantId, agentName);
    return this.workflowService.reset(agent.id, agent.tenant_id);
  }

  /**
   * Runs the steps before the model on a sample message. The guardrails and
   * decision models of the steps are called for real; the model is not.
   */
  @Post('routing/:agentName/workflow/test')
  @HttpCode(200)
  @Throttle(SERVICE_TEST_THROTTLE)
  async test(
    @TenantCtx() ctx: TenantContext,
    @Param('agentName') agentName: string,
    @Body() raw: unknown,
  ): Promise<WorkflowTestResult> {
    const body = jsonObject<Partial<WorkflowTestInput>>(raw);
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (message === '') throw new BadRequestException('Enter a message to test the workflow with');
    if (message.length > TEST_MESSAGE_MAX_CHARS) {
      throw new BadRequestException(
        `A test message holds at most ${TEST_MESSAGE_MAX_CHARS} characters`,
      );
    }
    await this.gate.assertAllowed(ctx);
    const agent = await this.resolveAgentService.resolve(ctx.tenantId, agentName);
    const definition = await this.testDefinition(agent, body.definition);
    return this.runtime.test(
      definition,
      { agentId: agent.id, tenantId: agent.tenant_id, tags: agent.tags ?? {} },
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

  /**
   * A draft sent with the test, else what the key has: its saved workflow, or
   * the one worked out from its routing when it never saved one.
   */
  private async testDefinition(agent: Agent, draft: unknown): Promise<WorkflowDefinition> {
    if (draft !== undefined && draft !== null) {
      return this.workflowService.prepare(agent.id, agent.tenant_id, draft);
    }
    const state = await this.workflowService.getState(agent.id, agent.tenant_id);
    // An unreadable saved workflow stops every request: a test must not run the default instead.
    if (state.problem) throw new BadRequestException(state.problem);
    return state.definition;
  }
}
