import {
  chosen,
  executionOf,
  masked,
  resolvedTo,
  step,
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
      step('already-private', 'condition', 'false'),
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
        path: 'request>already-private:false>mask>model',
        metadata: { private: 'true' },
        masked: 1,
      });
    });

    it('forwards to the model a step chose, without the routing or the saved parameters of the key', async () => {
      p.begin.mockResolvedValue(
        executionOf({ steps, route: chosen }, { resolved: resolvedTo(chosen) }),
      );
      const { meta } = await p.svc.proxyRequest(p.opts());

      expect(p.resolve).not.toHaveBeenCalled();
      expect(p.getModelParams).not.toHaveBeenCalled();
      expect(p.tryForwardToProvider.mock.calls[0][0]).toMatchObject({
        provider: 'mistral',
        model: 'mistral-small',
        authType: 'api_key',
        body: masked,
        paramMergeContext: undefined,
      });
      expect(meta).toMatchObject({ model: 'mistral-small', provider: 'mistral' });
      expect(meta.workflow).toMatchObject({ path: 'request>already-private:false>mask>model' });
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
      expect(meta.workflow).toMatchObject({ path: 'request>already-private:false>mask>model' });
      expect(unrouted.ownAnswer).toBe(true);
      expect(p.tryForwardToProvider).toHaveBeenCalledTimes(1);
    });

    it('does not try another model when the one a step chose fails', async () => {
      p.tryForwardToProvider.mockResolvedValue({
        response: new Response('{"error":{"message":"down"}}', { status: 503 }),
        isGoogle: false,
        isAnthropic: false,
        isChatGpt: false,
      });
      p.begin.mockResolvedValue(
        executionOf({ steps, route: chosen }, { resolved: resolvedTo(chosen) }),
      );
      const result = await p.svc.proxyRequest(p.opts());

      expect(result.forward.response.status).toBe(503);
      expect(p.tryFallbacks).not.toHaveBeenCalled();
      expect(result.meta.workflow).toMatchObject({ masked: 0 });
    });
  });
});
