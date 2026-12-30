import type { ModelRoute } from 'manifest-shared';
import type { ModelPricingCacheService } from '../../../model-prices/model-pricing-cache.service';
import type { ProviderClient } from '../provider-client';
import type { ProxyFallbackService } from '../proxy-fallback.service';
import { WorkflowModelCaller } from '../workflow-model-caller';

const route: ModelRoute = { provider: 'openai', authType: 'api_key', model: 'gpt-4o-mini' };
const context = { agentId: 'agent-1', tenantId: 'tenant-1' };
const body = { model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'Is it private?' }] };
const completion = {
  choices: [{ message: { role: 'assistant', content: 'yes' } }],
  usage: { prompt_tokens: 10, completion_tokens: 5 },
};
const jsonResponse = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
const forwardOf = (response: Response) => ({
  response,
  isGoogle: false,
  isAnthropic: false,
  isChatGpt: false,
});

describe('WorkflowModelCaller: what a call used', () => {
  const tryForwardToProvider = jest.fn();
  const getByModel = jest.fn();
  const resolveCredentialsForRoute = jest.fn();
  const caller = new WorkflowModelCaller(
    { resolveCredentialsForRoute, tryForwardToProvider } as unknown as ProxyFallbackService,
    {} as ProviderClient,
    { getByModel } as unknown as ModelPricingCacheService,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    resolveCredentialsForRoute.mockResolvedValue({ ok: true, apiKey: 'sk', rawApiKey: 'sk' });
    tryForwardToProvider.mockResolvedValue(forwardOf(jsonResponse(completion)));
  });

  it('counts the tokens of the call and prices them for the provider of the route', async () => {
    getByModel.mockReturnValue({ input_price_per_token: 0.001, output_price_per_token: 0.01 });
    const answer = await caller.call(route, body, context);
    expect(getByModel).toHaveBeenCalledWith('gpt-4o-mini', 'openai');
    expect(answer.usage.calls).toBe(1);
    expect(answer.usage.inputTokens).toBe(10);
    expect(answer.usage.outputTokens).toBe(5);
    expect(answer.usage.costUsd).toBeCloseTo(0.06, 10);
  });

  it('prices the tokens read from a cache at their own rate', async () => {
    getByModel.mockReturnValue({
      input_price_per_token: 0.001,
      output_price_per_token: 0.01,
      cache_read_price_per_token: 0.0001,
    });
    const usage = { prompt_tokens: 10, completion_tokens: 5, cache_read_tokens: 4 };
    tryForwardToProvider.mockResolvedValue(forwardOf(jsonResponse({ ...completion, usage })));
    const answer = await caller.call(route, body, context);
    expect(answer.usage.costUsd).toBeCloseTo(6 * 0.001 + 4 * 0.0001 + 5 * 0.01, 10);
  });

  it('takes the cost the provider reports over its own estimate', async () => {
    getByModel.mockReturnValue({ input_price_per_token: 0.001, output_price_per_token: 0.01 });
    const usage = { prompt_tokens: 10, completion_tokens: 5, cost: 0.0042 };
    tryForwardToProvider.mockResolvedValue(forwardOf(jsonResponse({ ...completion, usage })));
    expect((await caller.call(route, body, context)).usage.costUsd).toBe(0.0042);
  });

  it('answers an unknown cost, not a free call, for a model without a price', async () => {
    getByModel.mockReturnValue(undefined);
    expect((await caller.call(route, body, context)).usage).toEqual({
      calls: 1,
      inputTokens: 10,
      outputTokens: 5,
      costUsd: null,
    });
  });

  it('counts a call on a subscription as free', async () => {
    const subscription: ModelRoute = { ...route, authType: 'subscription' };
    expect((await caller.call(subscription, body, context)).usage.costUsd).toBe(0);
  });

  it.each([
    ['no usage', { choices: [] }],
    ['nothing at all', null],
  ])('counts one call and no token for an answer with %s', async (_, answer) => {
    tryForwardToProvider.mockResolvedValue(forwardOf(jsonResponse(answer)));
    expect((await caller.call(route, body, context)).usage).toEqual({
      calls: 1,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: null,
    });
  });
});
