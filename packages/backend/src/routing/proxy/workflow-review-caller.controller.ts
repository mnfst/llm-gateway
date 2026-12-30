import { Controller, Get, HttpException, HttpStatus, Param, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { WorkflowReviewAnswer } from 'manifest-shared';
import { Public } from '../../common/decorators/public.decorator';
import { AgentKeyAuthGuard } from '../../otlp/guards/agent-key-auth.guard';
import type { IngestionContext } from '../../otlp/interfaces/ingestion-context.interface';
import { WorkflowReviewService } from '../workflow/workflow-review.service';

type AgentRequest = Request & { ingestionContext: IngestionContext };

/**
 * `GET /v1/reviews/:id`: what became of an answer that a step of the key's
 * workflow held for a person. The id is the `X-Manifest-Workflow-Review`
 * header of the response that was held. Authenticated by the same agent key:
 * a key reads its own reviews only. The answer comes once it is released.
 */
@Controller('v1')
@Public()
@UseGuards(AgentKeyAuthGuard)
export class WorkflowReviewCallerController {
  constructor(private readonly reviews: WorkflowReviewService) {}

  @Get('reviews/:id')
  async get(@Req() req: AgentRequest, @Param('id') id: string): Promise<WorkflowReviewAnswer> {
    const review = await this.reviews.forCaller(req.ingestionContext.agentId, id);
    if (review) return review;
    throw new HttpException(
      {
        error: {
          message: `No answer of this key is held under '${id}'`,
          type: 'invalid_request_error',
          code: 'review_not_found',
        },
      },
      HttpStatus.NOT_FOUND,
    );
  }
}
