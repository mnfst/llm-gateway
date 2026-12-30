import type { ConfigService } from '@nestjs/config';
import type { ModelRoute, WorkflowRunResult, WorkflowTraceStep } from 'manifest-shared';
import type { AutofixService } from '../../autofix/autofix.service';
import type { LimitCheckService } from '../../../notifications/services/limit-check.service';
import type { ModelDiscoveryService } from '../../../model-discovery/model-discovery.service';
import type { ResolveService } from '../../resolve/resolve.service';
import type { AgentModelParamsService } from '../../routing-core/agent-model-params.service';
import type { ProviderKeyService } from '../../routing-core/provider-key.service';
import type { ProviderParamSpecService } from '../../routing-core/provider-param-spec.service';
import { failedWorkflow } from '../../workflow/workflow-engine';
import type { ProxyFallbackService } from '../proxy-fallback.service';
import { ProxyService } from '../proxy.service';
import type { SessionMomentumService } from '../session-momentum.service';
import type { ThinkingBlockCache } from '../thinking-block-cache';
import type { ThoughtSignatureCache } from '../thought-signature-cache';
import type { ResolveResponse } from '../../dto/resolve-response';
import type { WorkflowExecution, WorkflowRuntimeService } from '../workflow-runtime.service';

export const openai: ModelRoute = { provider: 'openai', authType: 'api_key', model: 'gpt-4o' };
export const chosen: ModelRoute = {
  provider: 'mistral',
  authType: 'api_key',
  model: 'mistral-small',
};
export const user = (content: string) => ({ messages: [{ role: 'user', content }] });
export const masked = user('mail [EMAIL_1]');
export const step = (nodeId: string, type: string, output: string | null, phase = 'request') =>
  ({ nodeId, type, output, phase, label: nodeId, durationMs: 0, detail: {} }) as WorkflowTraceStep;

/** A run of a workflow as the runtime hands it over, before the model. */
export function executionOf(
  result: Partial<WorkflowRunResult>,
  over: Partial<WorkflowExecution> = {},
): WorkflowExecution {
  const walk = failedWorkflow('');
  Object.assign(walk.result, { outcome: 'model', error: null }, result);
  return {
    walk,
    body: masked,
    routingBody: masked,
    tenantId: 'tenant-1',
    agentId: 'agent-1',
    requestId: 'req-1',
    finished: false,
    ...over,
  };
}
/** The id of the custom tier a model step of the workflow names. */
export const TIER_ID = 'tier-private';
/** What routing answers for a custom tier that was chosen: the shape of a header match. */
export const tierRouting = (route: ModelRoute, fallbacks: ModelRoute[] = []): ResolveResponse => ({
  tier: 'standard',
  route,
  fallback_routes: fallbacks.length > 0 ? fallbacks : null,
  response_mode: 'buffered',
  confidence: 1,
  score: 0,
  reason: 'header-match',
  header_tier_id: TIER_ID,
  header_tier_name: 'Private',
  header_tier_color: 'violet',
});

/** A ProxyService whose collaborators are mocks, with the runtime of the workflows. */
export function workflowProxy() {
  const resolve = jest.fn();
  const checkLimits = jest.fn();
  const tryForwardToProvider = jest.fn();
  const tryFallbacks = jest.fn();
  const getModelParams = jest.fn();
  const getSpecs = jest.fn();
  const begin = jest.fn();
  const onWorkflow = jest.fn();
  resolve.mockResolvedValue({
    tier: 'standard',
    route: openai,
    fallback_routes: null,
    confidence: 0.9,
    score: 5,
    reason: 'scored',
  });
  checkLimits.mockResolvedValue(null);
  getModelParams.mockResolvedValue(null);
  getSpecs.mockResolvedValue([]);
  tryForwardToProvider.mockResolvedValue({
    response: new Response('{"ok":true}', { status: 200 }),
    isGoogle: false,
    isAnthropic: false,
    isChatGpt: false,
  });
  const resolveLazy = jest.fn(async (agentId, tenantId, resolveInput, ...rest) => {
    const input = await resolveInput();
    return resolve(agentId, tenantId, input.messages, ...rest);
  });
  /** The header match of the custom tiers, as routing does it on its own. */
  const resolveHeaderTier = jest.fn().mockResolvedValue(null);
  /** The route of the custom tier a model step names. */
  const resolveHeaderTierById = jest.fn().mockResolvedValue(null);
  const pinRouteKeyLabel = jest.fn(async (_agentId, _tenantId, route) => route);
  const getModelsForAgent = jest.fn().mockResolvedValue([]);
  const maybeHeal = jest.fn().mockResolvedValue(null);
  const resolveService = {
    resolve,
    resolveLazy,
    resolveHeaderTier,
    resolveHeaderTierById,
    pinRouteKeyLabel,
  };
  const providerKeyService = {
    selectProviderKey: jest.fn().mockResolvedValue({
      apiKey: 'decrypted-key',
      id: 'up-default',
      region: null,
      label: 'Default',
      priority: 0,
    }),
    getProviderApiKey: jest.fn().mockResolvedValue('decrypted-key'),
  };
  const oauth = { unwrapToken: jest.fn().mockResolvedValue(null) } as never;
  const momentum = {
    recordTier: jest.fn(),
    recordCategory: jest.fn(),
    getRecentTiers: jest.fn().mockReturnValue([]),
    getRecentCategories: jest.fn().mockReturnValue([]),
  };
  const svc = new ProxyService(
    resolveService as unknown as ResolveService,
    { getModelsForAgent } as unknown as ModelDiscoveryService,
    providerKeyService as unknown as ProviderKeyService,
    oauth,
    oauth,
    oauth,
    oauth,
    oauth,
    oauth,
    momentum as unknown as SessionMomentumService,
    { checkLimits } as unknown as LimitCheckService,
    { tryForwardToProvider, tryFallbacks } as unknown as ProxyFallbackService,
    { get: jest.fn().mockReturnValue(undefined) } as unknown as ConfigService,
    { retrieve: jest.fn().mockReturnValue(null) } as unknown as ThoughtSignatureCache,
    { retrieve: jest.fn().mockReturnValue(null) } as unknown as ThinkingBlockCache,
    { get: getModelParams } as unknown as AgentModelParamsService,
    { getSpecs } as unknown as ProviderParamSpecService,
    { maybeHeal } as unknown as AutofixService,
    { begin } as unknown as WorkflowRuntimeService,
  );
  const opts = (over: Partial<Parameters<ProxyService['proxyRequest']>[0]> = {}) => ({
    agentId: 'agent-1',
    body: user('mail jane@acme.com'),
    sessionKey: 'sess-1',
    sessionCacheKey: 'cache-sess-1',
    tenantId: 'tenant-1',
    agentName: 'demo-agent',
    onWorkflow,
    ...over,
  });
  return {
    svc,
    opts,
    resolve,
    resolveLazy,
    resolveHeaderTier,
    resolveHeaderTierById,
    getModelsForAgent,
    maybeHeal,
    checkLimits,
    tryForwardToProvider,
    tryFallbacks,
    getModelParams,
    begin,
    onWorkflow,
  };
}

/** The text of the answer a caller reads, sent whole or as a stream. */
export async function answerOf(response: Response): Promise<string> {
  const text = await response.text();
  if (!text.startsWith('data:')) return JSON.parse(text).choices[0].message.content;
  return JSON.parse(text.split('\n')[0].slice('data: '.length)).choices[0].delta.content;
}
