import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  WORKFLOW_REVIEW_DECISIONS,
  WORKFLOW_REVIEW_STATUSES,
  type WorkflowReviewDecision,
  type WorkflowReviewDetail,
  type WorkflowReviewList,
  type WorkflowReviewStatus,
} from 'manifest-shared';
import { TenantCtx, TenantContext } from '../../common/decorators/tenant-context.decorator';
import { ResolveAgentService } from '../routing-core/resolve-agent.service';
import { WorkflowReviewService } from './workflow-review.service';

function oneOf<T extends string>(value: unknown, allowed: readonly T[], what: string): T {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as T;
  }
  throw new BadRequestException(`${what} must be one of: ${allowed.join(', ')}`);
}

/** An account without a key has no tenant yet, and so no review. */
function tenantOf(ctx: TenantContext): string {
  if (!ctx.tenantId) throw new NotFoundException('Review not found');
  return ctx.tenantId;
}

/**
 * The answers held for a person, for the people of the account: list them,
 * read one, release it or keep it back.
 */
@Controller('api/v1/workflow-reviews')
export class WorkflowReviewController {
  constructor(
    private readonly reviews: WorkflowReviewService,
    private readonly resolveAgentService: ResolveAgentService,
  ) {}

  @Get()
  async list(
    @TenantCtx() ctx: TenantContext,
    @Query('status') status?: string,
    @Query('agent_name') agentName?: string,
    @Query('limit') limit?: string,
  ): Promise<WorkflowReviewList> {
    if (!ctx.tenantId) return { reviews: [], pending: 0 };
    const wanted: WorkflowReviewStatus | undefined =
      status === undefined || status === ''
        ? undefined
        : oneOf(status, WORKFLOW_REVIEW_STATUSES, 'status');
    const agent = agentName
      ? await this.resolveAgentService.resolve(ctx.tenantId, agentName)
      : undefined;
    return this.reviews.list(ctx.tenantId, {
      status: wanted,
      agentId: agent?.id,
      limit: limit === undefined ? undefined : Number(limit),
    });
  }

  @Get(':id')
  get(@TenantCtx() ctx: TenantContext, @Param('id') id: string): Promise<WorkflowReviewDetail> {
    return this.reviews.get(tenantOf(ctx), id);
  }

  /** `{ decision: 'approve' | 'reject' }`: release the answer to the caller, or keep it back. */
  @Post(':id/decision')
  @HttpCode(200)
  decide(
    @TenantCtx() ctx: TenantContext,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<WorkflowReviewDetail> {
    const raw = body && typeof body === 'object' ? (body as { decision?: unknown }).decision : null;
    const decision: WorkflowReviewDecision = oneOf(raw, WORKFLOW_REVIEW_DECISIONS, 'decision');
    return this.reviews.decide(tenantOf(ctx), id, decision, ctx.userId);
  }
}
