import {
  TIER_ID,
  chosen,
  executionOf,
  masked,
  step,
  tierRouting,
  user,
  workflowProxy,
} from './proxy.service.workflow.helpers';

describe('ProxyService with the workflow of a key', () => {
  let p: ReturnType<typeof workflowProxy>;
  beforeEach(() => {
    p = workflowProxy();
  });

  describe('before the steps run', () => {
    it('hands the runtime the request of the key: bodies, API, headers, tags, request id, signal', async () => {
      p.begin.mockResolvedValue(null);
      const signal = new AbortController().signal;
      const body = { input: 'mail jane@acme.com' };
      const routingBody = { input: 'routing view' };
      const headers = { 'x-manifest-metadata-private': 'true' };
      const tags = { team: 'support' };
      const request = { body, routingBody, apiMode: 'responses' as const, headers, tags };
      await p.svc.proxyRequest(p.opts({ ...request, requestId: 'req-1', signal }));
      expect(p.begin).toHaveBeenCalledTimes(1);
      expect(p.begin).toHaveBeenCalledWith({
        agentId: 'agent-1',
        tenantId: 'tenant-1',
        body,
        routingBody,
        apiMode: 'responses',
        headers,
        tags,
        requestId: 'req-1',
        signal,
      });
    });

    it('serves a key without a workflow as it always did', async () => {
      p.begin.mockResolvedValue(null);
      const body = user('mail jane@acme.com');
      const result = await p.svc.proxyRequest(p.opts({ body }));
      expect(p.begin.mock.calls[0][0]).toMatchObject({ apiMode: 'chat_completions' });
      expect(p.tryForwardToProvider.mock.calls[0][0]).toMatchObject({ body, model: 'gpt-4o' });
      expect(result.meta).toMatchObject({ tier: 'standard', model: 'gpt-4o' });
      expect(result.meta.workflow).toBeUndefined();
      expect(p.onWorkflow).not.toHaveBeenCalled();
    });

    // Good test: a key that never saved a workflow keeps the header match of its custom
    // tiers, on a request that leaves the model to Manifest and on one that names a model.
    it('lets routing match the custom tiers of a key without a workflow by header', async () => {
      p.begin.mockResolvedValue(null);
      const headers = { 'x-manifest-tier': 'private' };
      await p.svc.proxyRequest(p.opts({ headers }));
      expect(p.resolveLazy.mock.calls[0].at(-1)).toBe(headers);

      // A matched tier outranks the model the body names.
      p.resolveHeaderTier.mockResolvedValue(tierRouting(chosen));
      const body = { ...user('hi'), model: 'gpt-4o-mini' };
      const { meta } = await p.svc.proxyRequest(p.opts({ headers, body }));
      expect(p.resolveHeaderTier).toHaveBeenCalledWith('agent-1', 'tenant-1', headers);
      expect(p.resolveHeaderTierById).not.toHaveBeenCalled();
      expect(meta).toMatchObject({ model: 'mistral-small', header_tier_id: TIER_ID });
    });

    it('runs no step for a request over a limit of the key', async () => {
      p.checkLimits.mockResolvedValue({
        metricType: 'cost',
        actual: 500,
        threshold: 100,
        period: 'month',
        target: { type: 'agent', agentName: 'demo-agent' },
      });
      const result = await p.svc.proxyRequest(p.opts());
      expect(result.meta).toMatchObject({ manifest_error_code: 'M200', reason: 'limit_exceeded' });
      expect(p.begin).not.toHaveBeenCalled();
      expect(p.onWorkflow).not.toHaveBeenCalled();
    });

    it('runs no step for a request without messages', async () => {
      await expect(p.svc.proxyRequest(p.opts({ body: {} as never }))).rejects.toMatchObject({
        code: 'M300',
      });
      expect(p.begin).not.toHaveBeenCalled();
    });
  });

  describe('a request the steps let through', () => {
    const steps = [
      step('request', 'start', 'next'),
      step('already-private', 'condition', 'else'),
      step('mask', 'guard', 'next'),
      step('model', 'inference', 'next'),
      step('restore', 'restore', 'next', 'response'),
    ];

    it('routes and forwards the bodies the steps changed, never the ones the caller sent', async () => {
      const routingBody = user('routing [EMAIL_1]');
      const execution = executionOf({ steps, masked: 1 }, { routingBody });
      p.begin.mockResolvedValue(execution);
      const result = await p.svc.proxyRequest(
        p.opts({ routingBody: user('routing jane@acme.com') }),
      );

      expect(p.resolve.mock.calls[0][2]).toEqual(routingBody.messages);
      expect(p.tryForwardToProvider).toHaveBeenCalledTimes(1);
      expect(p.tryForwardToProvider.mock.calls[0][0].body).toBe(masked);
      expect(JSON.stringify(p.tryForwardToProvider.mock.calls[0][0])).not.toContain(
        'jane@acme.com',
      );
      expect(result.forward.response.status).toBe(200);
      expect(p.onWorkflow).toHaveBeenCalledWith(execution);
    });

    it('follows the routing of the key and reports the path taken before the model', async () => {
      p.begin.mockResolvedValue(executionOf({ steps, masked: 1, metadata: { private: 'true' } }));
      const { meta } = await p.svc.proxyRequest(p.opts());

      expect(p.resolve).toHaveBeenCalledTimes(1);
      expect(meta).toMatchObject({ tier: 'standard', model: 'gpt-4o', provider: 'openai' });
      expect(meta.manifest_error_code).toBeUndefined();
      expect(meta.workflow).toEqual({
        path: 'request>already-private:else>mask>model',
        metadata: { private: 'true' },
        masked: 1,
      });
    });

    describe('a model step that uses the routing of the key', () => {
      const headers = { 'x-manifest-tier': 'private' };

      // Good test: once a workflow is saved its If steps decide. The header that used to
      // send a request to a custom tier must not do it behind the back of the workflow.
      it('does not let routing match a custom tier by header', async () => {
        p.begin.mockResolvedValue(executionOf({ steps, tier: null }));
        const { meta } = await p.svc.proxyRequest(p.opts({ headers }));

        expect(p.resolveHeaderTierById).not.toHaveBeenCalled();
        expect(p.resolveLazy).toHaveBeenCalledTimes(1);
        expect(p.resolveLazy.mock.calls[0].at(-1)).toBeUndefined();
        expect(p.resolveHeaderTier).not.toHaveBeenCalled();
        expect(meta).toMatchObject({ tier: 'standard', model: 'gpt-4o' });
      });

      it('honours the model named in the body, and still matches no tier by header', async () => {
        p.getModelsForAgent.mockResolvedValue([
          { id: 'gpt-4o-mini', provider: 'openai', authType: 'api_key' },
        ]);
        const body = { ...masked, model: 'gpt-4o-mini' };
        p.begin.mockResolvedValue(executionOf({ steps, tier: null }, { body, routingBody: body }));
        const { meta } = await p.svc.proxyRequest(p.opts({ headers }));

        expect(p.resolveHeaderTier).not.toHaveBeenCalled();
        expect(p.resolveLazy).not.toHaveBeenCalled();
        expect(p.tryForwardToProvider.mock.calls[0][0]).toMatchObject({ model: 'gpt-4o-mini' });
        expect(meta).toMatchObject({ model: 'gpt-4o-mini', provider: 'openai' });
      });

      it('still hands the headers of the caller to the provider call', async () => {
        p.begin.mockResolvedValue(executionOf({ steps, tier: null }));
        await p.svc.proxyRequest(p.opts({ headers: { ...headers, 'anthropic-beta': 'tools-1' } }));
        expect(p.tryForwardToProvider.mock.calls[0][0]).toMatchObject({
          clientAnthropicBeta: 'tools-1',
        });
      });
    });

    // Good test: Autofix may rename the model and send the request again. That second
    // routing pass belongs to the same request: it must not match a tier by header either.
    it('does not match a custom tier by header when Autofix retries on another model', async () => {
      const headers = { 'x-manifest-tier': 'private' };
      p.getModelsForAgent.mockResolvedValue([
        { id: 'gpt-4o-mini', provider: 'openai', authType: 'api_key' },
      ]);
      p.tryForwardToProvider.mockResolvedValueOnce({
        response: new Response('{"error":{"message":"unknown model"}}', { status: 400 }),
        isGoogle: false,
        isAnthropic: false,
        isChatGpt: false,
        wireRequestBody: { model: 'gpt-4o', messages: masked.messages },
        wireApiMode: 'chat_completions',
        retryWireBody: jest.fn(),
      });
      p.maybeHeal.mockImplementation(
        async (params: { reforward: (b: Record<string, unknown>) => Promise<unknown> }) => ({
          forward: await params.reforward({ model: 'gpt-4o-mini', messages: masked.messages }),
          record: { outcome: 'healed', attempts: 1, original_http_status: 400, chain: [] },
        }),
      );
      p.begin.mockResolvedValue(executionOf({ steps, tier: null }));
      const result = await p.svc.proxyRequest(p.opts({ headers }));

      expect(result.forward.response.status).toBe(200);
      expect(p.tryForwardToProvider).toHaveBeenCalledTimes(2);
      expect(p.tryForwardToProvider.mock.calls[1][0]).toMatchObject({ model: 'gpt-4o-mini' });
      expect(p.resolveHeaderTier).not.toHaveBeenCalled();
    });

    // Good test: "no provider connected" is Manifest speaking, not a model: the steps placed
    // after the model have nothing to check, and must not replace the message.
    it('marks a message of Manifest itself as its own answer, and an answer of a model not', async () => {
      const answered = executionOf({ steps });
      p.begin.mockResolvedValue(answered);
      await p.svc.proxyRequest(p.opts());
      expect(answered.ownAnswer).toBeUndefined();

      const unrouted = executionOf({ steps });
      p.begin.mockResolvedValue(unrouted);
      p.resolve.mockResolvedValue({
        tier: 'standard',
        route: null,
        fallback_routes: null,
        confidence: 0.9,
        score: 5,
        reason: 'scored',
      });
      const { meta } = await p.svc.proxyRequest(p.opts());
      expect(meta.manifest_error_code).toMatch(/^M\d{3}$/);
      expect(meta.workflow).toMatchObject({ path: 'request>already-private:else>mask>model' });
      expect(unrouted.ownAnswer).toBe(true);
      expect(p.tryForwardToProvider).toHaveBeenCalledTimes(1);
    });
  });
});
