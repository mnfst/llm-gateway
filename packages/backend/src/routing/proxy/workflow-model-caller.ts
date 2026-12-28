import { Injectable, Logger } from '@nestjs/common';
import type { ModelRoute } from 'manifest-shared';
import { computeTokenCost } from '../../common/utils/cost-calculator';
import { ModelPricingCacheService } from '../../model-prices/model-pricing-cache.service';
import { unwrapCodeAssistResponse } from '../oauth/gemini/codeassist-envelope';
import type { StepUsage } from '../workflow/workflow-steps';
import { ProviderClient, type ForwardResult } from './provider-client';
import { ProxyFallbackService, normalizeProviderModel } from './proxy-fallback.service';
import { parseUsageObject } from './stream-writer';

/** Upper bound of one step call, whatever the step's own timeout says. */
const STEP_CALL_SAFETY_TIMEOUT_MS = 2 * 60_000;

export interface ModelCallContext {
  agentId: string;
  tenantId: string;
  signal?: AbortSignal;
}

export interface ModelAnswer {
  /** The answer as a Chat Completions object, whatever the provider speaks. */
  json: unknown;
  usage: StepUsage;
}

/** The provider refused a step's call. The message is a short machine token. */
export class WorkflowModelError extends Error {
  constructor(readonly status: number) {
    super(`http_${status}`);
    this.name = 'WorkflowModelError';
  }
}

/**
 * One non-streaming call to a model, for a workflow step (AI check, detection).
 * Uses the same credentials, endpoints and format conversions as a routed
 * request, and reports what the call used.
 */
@Injectable()
export class WorkflowModelCaller {
  private readonly logger = new Logger(WorkflowModelCaller.name);

  constructor(
    private readonly fallbackService: ProxyFallbackService,
    private readonly providerClient: ProviderClient,
    private readonly pricing: ModelPricingCacheService,
  ) {}

  /** The model id as its provider expects it. */
  modelId(route: ModelRoute): string {
    return normalizeProviderModel(route.provider, route.model);
  }

  async call(
    route: ModelRoute,
    body: Record<string, unknown>,
    context: ModelCallContext,
  ): Promise<ModelAnswer> {
    const { agentId, tenantId } = context;
    const credentials = await this.fallbackService.resolveCredentialsForRoute({
      agentId,
      tenantId,
      provider: route.provider,
      authType: route.authType,
      providerKeyLabel: route.keyLabel ?? undefined,
    });
    if (!credentials.ok) throw new Error('no_credentials');

    const model = this.modelId(route);
    const limit = AbortSignal.timeout(STEP_CALL_SAFETY_TIMEOUT_MS);
    const forward = await this.fallbackService.tryForwardToProvider({
      provider: route.provider,
      apiKey: credentials.apiKey,
      model,
      body,
      stream: false,
      sessionKey: 'workflow',
      signal: context.signal ? AbortSignal.any([context.signal, limit]) : limit,
      agentId,
      tenantId,
      rawApiKey: credentials.rawApiKey,
      providerKeyLabel: credentials.keyLabel,
      authType: route.authType,
      apiMode: 'chat_completions',
      resourceUrl: credentials.resourceUrl,
      providerRegion: credentials.providerRegion,
      tenantProviderId: credentials.tenantProviderId,
    });
    if (!forward.response.ok) {
      this.logger.warn(
        `Workflow step model ${route.provider}/${route.model} answered HTTP ${forward.response.status}`,
      );
      throw new WorkflowModelError(forward.response.status);
    }
    const json = await this.toChatCompletion(forward, model);
    return { json, usage: this.usageOf(json, route) };
  }

  /** Same conversions as a non-streaming routed answer, down to one format. */
  private async toChatCompletion(forward: ForwardResult, model: string): Promise<unknown> {
    try {
      if (forward.isGoogle) {
        const raw = (await forward.response.json()) as Record<string, unknown>;
        const data = forward.isCodeAssist ? unwrapCodeAssistResponse(raw) : raw;
        return this.providerClient.convertGoogleResponse(data, model);
      }
      if (forward.isAnthropic) {
        const data = (await forward.response.json()) as Record<string, unknown>;
        return this.providerClient.convertAnthropicResponse(data, model);
      }
      if (forward.isChatGpt || forward.isResponses) {
        const text = await forward.response.text();
        const start = text.trimStart();
        return start.startsWith('event:') || start.startsWith('data:')
          ? this.providerClient.collectChatGptSseResponse(text, model)
          : this.providerClient.convertChatGptResponse(JSON.parse(text), model);
      }
      return await forward.response.json();
    } catch {
      throw new Error('unreadable');
    }
  }

  private usageOf(json: unknown, route: ModelRoute): StepUsage {
    const usage = parseUsageObject((json as { usage?: unknown } | null)?.usage);
    const inputTokens = usage?.prompt_tokens ?? 0;
    const outputTokens = usage?.completion_tokens ?? 0;
    const costUsd = computeTokenCost({
      inputTokens,
      outputTokens,
      cacheReadTokens: usage?.cache_read_tokens,
      cacheCreationTokens: usage?.cache_creation_tokens,
      model: route.model,
      pricing: this.pricing.getByModel(route.model, route.provider),
      isSubscription: route.authType === 'subscription',
      reportedCostUsd: usage?.reported_cost_usd,
    });
    return { calls: 1, inputTokens, outputTokens, costUsd };
  }
}
