import { Logger } from '@nestjs/common';
import type { ModelRoute } from 'manifest-shared';
import type { ModelPricingCacheService } from '../../../model-prices/model-pricing-cache.service';
import type { ProviderClient } from '../provider-client';
import type { ProxyFallbackService } from '../proxy-fallback.service';
import { WorkflowModelCaller, WorkflowModelError } from '../workflow-model-caller';

const route: ModelRoute = { provider: 'openai', authType: 'api_key', model: 'gpt-4o-mini' };
const context = { agentId: 'agent-1', tenantId: 'tenant-1' };
const body = { model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'Is it private?' }] };
const credentials = {
  ok: true,
  apiKey: 'sk-unwrapped',
  rawApiKey: 'sk-raw',
  resourceUrl: 'https://resource.example',
  providerRegion: 'eu',
  tenantProviderId: 'tp-1',
  keyLabel: 'Work',
};
const completion = {
  choices: [{ message: { role: 'assistant', content: 'yes' } }],
  usage: { prompt_tokens: 10, completion_tokens: 5 },
};
const jsonResponse = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });
const forwardOf = (response: Response, flags: Record<string, boolean> = {}) => ({
  response,
  isGoogle: false,
  isAnthropic: false,
  isChatGpt: false,
  ...flags,
});

describe('WorkflowModelError', () => {
  it('carries the status as a short machine token, never the text of the provider', () => {
    const error = new WorkflowModelError(429);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ name: 'WorkflowModelError', message: 'http_429', status: 429 });
  });
});

describe('WorkflowModelCaller', () => {
  const resolveCredentialsForRoute = jest.fn();
  const tryForwardToProvider = jest.fn();
  const convertGoogleResponse = jest.fn();
  const convertAnthropicResponse = jest.fn();
  const collectChatGptSseResponse = jest.fn();
  const convertChatGptResponse = jest.fn();
  const getByModel = jest.fn();
  const caller = new WorkflowModelCaller(
    { resolveCredentialsForRoute, tryForwardToProvider } as unknown as ProxyFallbackService,
    {
      convertGoogleResponse,
      convertAnthropicResponse,
      collectChatGptSseResponse,
      convertChatGptResponse,
    } as unknown as ProviderClient,
    { getByModel } as unknown as ModelPricingCacheService,
  );
  let warn: jest.SpyInstance;

  beforeEach(() => {
    jest.resetAllMocks();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    resolveCredentialsForRoute.mockResolvedValue(credentials);
    tryForwardToProvider.mockResolvedValue(forwardOf(jsonResponse(completion)));
  });
  afterEach(() => jest.restoreAllMocks());

  describe('modelId', () => {
    it('answers the id the provider serves the model under', () => {
      expect(caller.modelId(route)).toBe('gpt-4o-mini');
      expect(
        caller.modelId({ provider: 'anthropic', authType: 'api_key', model: 'claude-sonnet-4.5' }),
      ).toBe('claude-sonnet-4-5');
    });
  });

  describe('credentials', () => {
    it('reads the credentials of the route for this key and tenant', async () => {
      await caller.call(route, body, context);
      expect(resolveCredentialsForRoute).toHaveBeenCalledWith({
        agentId: 'agent-1',
        tenantId: 'tenant-1',
        provider: 'openai',
        authType: 'api_key',
        providerKeyLabel: undefined,
      });
    });

    it.each([
      ['a pinned connection', 'Work', 'Work'],
      ['no pinned connection', null, undefined],
    ])('asks for %s', async (_, keyLabel, providerKeyLabel) => {
      await caller.call({ ...route, keyLabel }, body, context);
      expect(resolveCredentialsForRoute.mock.calls[0][0]).toMatchObject({ providerKeyLabel });
    });

    it('calls no provider when the key has no credentials for the route', async () => {
      resolveCredentialsForRoute.mockResolvedValue({
        ok: false,
        reason: 'no_provider_key',
        tenantProviderId: null,
      });
      await expect(caller.call(route, body, context)).rejects.toThrow('no_credentials');
      expect(tryForwardToProvider).not.toHaveBeenCalled();
    });
  });

  describe('forward', () => {
    it('sends one non-streaming Chat Completions call with the credentials it resolved', async () => {
      const dotted = { provider: 'anthropic', authType: 'subscription', model: 'claude-haiku-4.5' };
      await caller.call(dotted as ModelRoute, body, context);
      expect(tryForwardToProvider).toHaveBeenCalledTimes(1);
      expect(tryForwardToProvider).toHaveBeenCalledWith({
        provider: 'anthropic',
        apiKey: 'sk-unwrapped',
        model: 'claude-haiku-4-5',
        body,
        stream: false,
        sessionKey: 'workflow',
        signal: expect.any(AbortSignal),
        agentId: 'agent-1',
        tenantId: 'tenant-1',
        rawApiKey: 'sk-raw',
        providerKeyLabel: 'Work',
        authType: 'subscription',
        apiMode: 'chat_completions',
        resourceUrl: 'https://resource.example',
        providerRegion: 'eu',
        tenantProviderId: 'tp-1',
      });
    });

    it('gives the call two minutes at most', async () => {
      const timeout = jest.spyOn(AbortSignal, 'timeout');
      await caller.call(route, body, context);
      expect(timeout).toHaveBeenCalledWith(120_000);
      const { signal } = tryForwardToProvider.mock.calls[0][0];
      expect(signal).toBe(timeout.mock.results[0].value);
      expect(signal.aborted).toBe(false);
    });

    it('stops the call when the caller of the request is gone', async () => {
      const gone = new AbortController();
      await caller.call(route, body, { ...context, signal: gone.signal });
      const { signal } = tryForwardToProvider.mock.calls[0][0];
      expect(signal.aborted).toBe(false);
      gone.abort();
      expect(signal.aborted).toBe(true);
    });

    it.each([[400], [429], [503]])(
      'fails with the status when the provider answers HTTP %s',
      async (status) => {
        const refusal = jsonResponse({ error: { message: 'the prompt said: secret' } }, status);
        tryForwardToProvider.mockResolvedValue(forwardOf(refusal));
        const failure = caller.call(route, body, context);
        await expect(failure).rejects.toBeInstanceOf(WorkflowModelError);
        await expect(failure).rejects.toMatchObject({ status, message: `http_${status}` });
        expect(warn).toHaveBeenCalledWith(
          `Workflow step model openai/gpt-4o-mini answered HTTP ${status}`,
        );
      },
    );
  });

  describe('answer', () => {
    it('answers an OpenAI-compatible completion as it is', async () => {
      const answer = await caller.call(route, body, context);
      expect(answer.json).toEqual(completion);
      expect(convertGoogleResponse).not.toHaveBeenCalled();
      expect(convertAnthropicResponse).not.toHaveBeenCalled();
      expect(convertChatGptResponse).not.toHaveBeenCalled();
    });

    it('converts a Google answer', async () => {
      const raw = { candidates: [{ content: { parts: [{ text: 'yes' }] } }] };
      tryForwardToProvider.mockResolvedValue(forwardOf(jsonResponse(raw), { isGoogle: true }));
      convertGoogleResponse.mockReturnValue(completion);
      expect((await caller.call(route, body, context)).json).toBe(completion);
      expect(convertGoogleResponse).toHaveBeenCalledWith(raw, 'gpt-4o-mini');
    });

    it('takes a Google answer out of its CodeAssist envelope first', async () => {
      const inner = { candidates: [] };
      const flags = { isGoogle: true, isCodeAssist: true };
      tryForwardToProvider.mockResolvedValue(
        forwardOf(jsonResponse({ response: inner, traceId: 't' }), flags),
      );
      convertGoogleResponse.mockReturnValue(completion);
      await caller.call(route, body, context);
      expect(convertGoogleResponse).toHaveBeenCalledWith(inner, 'gpt-4o-mini');
    });

    it('converts an Anthropic answer', async () => {
      const raw = { content: [{ type: 'text', text: 'yes' }] };
      tryForwardToProvider.mockResolvedValue(forwardOf(jsonResponse(raw), { isAnthropic: true }));
      convertAnthropicResponse.mockReturnValue(completion);
      expect((await caller.call(route, body, context)).json).toBe(completion);
      expect(convertAnthropicResponse).toHaveBeenCalledWith(raw, 'gpt-4o-mini');
    });

    it.each([
      ['ChatGPT', { isChatGpt: true }],
      ['Responses', { isResponses: true }],
    ])('converts a %s answer sent as JSON', async (_, flags) => {
      const raw = { output: [{ type: 'message' }] };
      tryForwardToProvider.mockResolvedValue(forwardOf(jsonResponse(raw), flags));
      convertChatGptResponse.mockReturnValue(completion);
      expect((await caller.call(route, body, context)).json).toBe(completion);
      expect(convertChatGptResponse).toHaveBeenCalledWith(raw, 'gpt-4o-mini');
      expect(collectChatGptSseResponse).not.toHaveBeenCalled();
    });

    it.each([
      ['event: response.completed\ndata: {}\n\n'],
      ['\n  data: {"type":"response.completed"}\n\n'],
    ])('collects a ChatGPT answer sent as events: %j', async (sse) => {
      tryForwardToProvider.mockResolvedValue(forwardOf(new Response(sse), { isChatGpt: true }));
      collectChatGptSseResponse.mockReturnValue(completion);
      expect((await caller.call(route, body, context)).json).toBe(completion);
      expect(collectChatGptSseResponse).toHaveBeenCalledWith(sse, 'gpt-4o-mini');
      expect(convertChatGptResponse).not.toHaveBeenCalled();
    });

    it.each([
      ['an answer that is not JSON', forwardOf(new Response('<html>busy</html>'))],
      ['a ChatGPT answer that is not JSON', forwardOf(new Response('busy'), { isChatGpt: true })],
      ['an Anthropic answer that is not JSON', forwardOf(new Response(''), { isAnthropic: true })],
    ])('fails as unreadable on %s', async (_, forward) => {
      tryForwardToProvider.mockResolvedValue(forward);
      await expect(caller.call(route, body, context)).rejects.toThrow(/^unreadable$/);
    });

    it('fails as unreadable when the answer cannot be converted', async () => {
      tryForwardToProvider.mockResolvedValue(forwardOf(jsonResponse({}), { isGoogle: true }));
      convertGoogleResponse.mockImplementation(() => {
        throw new TypeError('candidates is undefined');
      });
      await expect(caller.call(route, body, context)).rejects.toThrow(/^unreadable$/);
    });
  });
});
