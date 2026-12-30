import {
  Controller,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response as ExpressResponse } from 'express';
import type { DecisionRequest, DecisionResponse } from 'manifest-shared';
import { Public } from '../../common/decorators/public.decorator';
import {
  isRecordableManifestCode,
  MANIFEST_CODE_TO_REASON,
  ManifestError,
} from '../../common/errors/manifest-error';
import { trackPendingWork } from '../../common/utils/pending-work';
import {
  describeLimitTarget,
  formatLimitAmount,
  limitTargetUrl,
} from '../../notifications/limit-target';
import { LimitCheckService } from '../../notifications/services/limit-check.service';
import { AgentKeyAuthGuard } from '../../otlp/guards/agent-key-auth.guard';
import type { IngestionContext } from '../../otlp/interfaces/ingestion-context.interface';
import { classifyCaller } from '../../routing/proxy/caller-classifier';
import { getDashboardUrl } from '../../routing/proxy/proxy-friendly-response';
import { ProxyMessageRecorder } from '../../routing/proxy/proxy-message-recorder';
import { ProxyRateLimiter } from '../../routing/proxy/proxy-rate-limiter';
import { sanitizeRequestHeaders } from '../../routing/proxy/request-headers';
import { ServiceCallGate } from '../service-call-gate';
import { decisionError, decisionFailure, decisionRefusal } from './decision-errors';
import { DecisionRequestError, parseDecisionRequest } from './decision-request';
import { DecisionService } from './decision.service';
import { DecisionsExceptionFilter } from './decisions-exception.filter';

type AgentRequest = Request & { ingestionContext: IngestionContext };

/**
 * `POST /v1/decisions`: the Decisions format on the gateway, authenticated by
 * an agent key like the rest of `/v1`. The model id selects which of the
 * account's decision model connections answers.
 *
 * A call is admitted like a request to `/v1/chat/completions`, by the same
 * services and in the same order: the plan (M204), the rate limits of the
 * tenant (M201) and of the IP (M202), a concurrency slot (M203), then the
 * blocking limits of the key and of its tags (M200). A refusal is recorded as
 * a Manifest Request, like the proxy's; a call that was admitted is not.
 *
 * The controller is declared in `ProxyModule`, which provides those services.
 */
// Its own limits per tenant and per IP apply, like the proxy's: the dashboard's throttler would cut real traffic at 100 a minute.
@Controller('v1')
@Public()
@SkipThrottle()
@UseGuards(AgentKeyAuthGuard)
@UseFilters(DecisionsExceptionFilter)
export class DecisionsController {
  private readonly logger = new Logger(DecisionsController.name);

  constructor(
    private readonly decisions: DecisionService,
    private readonly gate: ServiceCallGate,
    private readonly rateLimiter: ProxyRateLimiter,
    private readonly limits: LimitCheckService,
    private readonly recorder: ProxyMessageRecorder,
    private readonly config: ConfigService,
  ) {}

  @Post('decisions')
  @HttpCode(200)
  async decide(
    @Req() req: AgentRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): Promise<DecisionResponse> {
    const startedAt = Date.now();
    const ctx = req.ingestionContext;
    let slotHeld = false;
    try {
      await this.gate.assertAllowed(ctx);
      this.rateLimiter.checkLimit(ctx.tenantId);
      this.rateLimiter.checkIpLimit(req.ip ?? '');
      this.rateLimiter.acquireSlot(ctx.tenantId);
      slotHeld = true;
      const request = this.parse(req.body);
      await this.assertWithinLimits(ctx);
      return await this.ask(ctx.tenantId, request, res);
    } catch (error) {
      if (!(error instanceof ManifestError)) throw error;
      this.recordRefusal(req, error, Date.now() - startedAt);
      throw decisionRefusal(error);
    } finally {
      // Also when the caller went away: the call it left ends, and frees its slot.
      if (slotHeld) this.rateLimiter.releaseSlot(ctx.tenantId);
    }
  }

  private async ask(
    tenantId: string,
    request: DecisionRequest,
    res: ExpressResponse,
  ): Promise<DecisionResponse> {
    const callerLeft = new AbortController();
    res.once('close', () => callerLeft.abort());
    // The caller can leave while the call is admitted, before anyone listens for it.
    if (res.closed) callerLeft.abort();
    try {
      return await this.decisions.decideByModel(tenantId, request, callerLeft.signal);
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

  /**
   * The blocking limits of the key and of its tags, as the proxy applies them.
   * A decision is not recorded, so it adds nothing to what a limit counts: it
   * is refused once the key's other requests reached the limit.
   */
  private async assertWithinLimits(ctx: IngestionContext): Promise<void> {
    const exceeded = await this.limits.checkLimits(ctx.tenantId, ctx.agentName, ctx.tags);
    if (!exceeded) return;
    const dashboardUrl = getDashboardUrl(this.config);
    throw new ManifestError('M200', HttpStatus.PAYMENT_REQUIRED, {
      threshold: formatLimitAmount(exceeded.metricType, exceeded.threshold),
      period: exceeded.period,
      target: describeLimitTarget(exceeded.target),
      used: formatLimitAmount(exceeded.metricType, exceeded.actual),
      dashboardUrl: limitTargetUrl(dashboardUrl, exceeded.target, 'guardrails'),
    });
  }

  /** The refusal as the proxy records its own: one Manifest Request, with the text the caller read. */
  private recordRefusal(req: AgentRequest, error: ManifestError, durationMs: number): void {
    if (!isRecordableManifestCode(error.code)) return;
    const model = (req.body as { model?: unknown } | undefined)?.model;
    const recorded = this.recorder
      .recordManifestBlockedRequest(req.ingestionContext, {
        httpStatus: error.getStatus(),
        errorMessage: error.message,
        errorCode: error.code,
        reason: MANIFEST_CODE_TO_REASON[error.code],
        model: typeof model === 'string' ? model : undefined,
        callerAttribution: classifyCaller(req.headers),
        requestHeaders: sanitizeRequestHeaders(req.headers),
        durationMs,
      })
      .catch((failure: unknown) =>
        this.logger.warn(`Failed to record a refused decision: ${(failure as Error).name}`),
      );
    void trackPendingWork(recorded);
  }
}
