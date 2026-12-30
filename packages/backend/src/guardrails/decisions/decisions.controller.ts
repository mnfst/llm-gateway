import {
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Post,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response as ExpressResponse } from 'express';
import type { DecisionRequest, DecisionResponse } from 'manifest-shared';
import { PlanService } from '../../billing/plan.service';
import { Public } from '../../common/decorators/public.decorator';
import { formatManifestError } from '../../common/errors/error-codes';
import { AgentKeyAuthGuard } from '../../otlp/guards/agent-key-auth.guard';
import type { IngestionContext } from '../../otlp/interfaces/ingestion-context.interface';
import { getDashboardUrl } from '../../routing/proxy/proxy-friendly-response';
import { decisionError, decisionFailure } from './decision-errors';
import { DecisionRequestError, parseDecisionRequest } from './decision-request';
import { DecisionService } from './decision.service';
import { DecisionsExceptionFilter } from './decisions-exception.filter';

type AgentRequest = Request & { ingestionContext: IngestionContext };

/**
 * `POST /v1/decisions`: the Decisions format on the gateway, authenticated by
 * an agent key like the rest of `/v1`. The model id selects which of the
 * account's decision model connections answers.
 */
@Controller('v1')
@Public()
@UseGuards(AgentKeyAuthGuard)
@UseFilters(DecisionsExceptionFilter)
export class DecisionsController {
  private readonly logger = new Logger(DecisionsController.name);

  constructor(
    private readonly decisions: DecisionService,
    private readonly plans: PlanService,
    private readonly config: ConfigService,
  ) {}

  @Post('decisions')
  @HttpCode(200)
  async decide(
    @Req() req: AgentRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): Promise<DecisionResponse> {
    const request = this.parse(req.body);
    await this.assertWithinPlan(req.ingestionContext);
    const callerLeft = new AbortController();
    res.once('close', () => callerLeft.abort());
    try {
      return await this.decisions.decideByModel(
        req.ingestionContext.tenantId,
        request,
        callerLeft.signal,
      );
    } catch (error) {
      const failure = decisionFailure(error, request.model);
      if (failure) throw failure;
      // The name only: a message could quote the input or the service's answer.
      this.logger.warn(`Decision failed unexpectedly: ${(error as Error).name}`);
      throw decisionError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'server_error',
        'Manifest encountered an internal error. Try again shortly.',
      );
    }
  }

  private parse(body: unknown): DecisionRequest {
    try {
      return parseDecisionRequest(body);
    } catch (error) {
      if (!(error instanceof DecisionRequestError)) throw error;
      throw decisionError(HttpStatus.BAD_REQUEST, 'invalid_request_error', error.message, {
        param: error.param,
      });
    }
  }

  /** The plan allowance of `/v1`: an account that may not route requests may not ask either. */
  private async assertWithinPlan(ctx: IngestionContext): Promise<void> {
    try {
      await this.plans.assertWithinRequestLimit(ctx);
    } catch (error) {
      if (!(error instanceof HttpException) || error.getStatus() !== HttpStatus.PAYMENT_REQUIRED) {
        throw error;
      }
      const upgradeUrl = `${getDashboardUrl(this.config)}/upgrade?reason=requests`;
      throw decisionError(
        HttpStatus.PAYMENT_REQUIRED,
        'insufficient_quota',
        formatManifestError('M204', { upgradeUrl }),
        { code: 'PLAN_LIMIT_REQUESTS' },
      );
    }
  }
}
