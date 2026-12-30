import {
  TIER_ID,
  chosen,
  executionOf,
  masked,
  openai,
  step,
  tierRouting,
  workflowProxy,
} from './proxy.service.workflow.helpers';

// A key with a saved workflow is routed by its If steps. A model step that names a custom
// tier gives the request what a header match on that tier gave it before.
describe('ProxyService: a model step of the workflow that uses a custom tier', () => {
  let p: ReturnType<typeof workflowProxy>;
  const steps = [
    step('request', 'start', 'next'),
    step('already-private', 'condition', 'else'),
    step('mask', 'guard', 'next'),
    step('model', 'inference', 'next'),
    step('restore', 'restore', 'next', 'response'),
  ];
  beforeEach(() => {
    p = workflowProxy();
  });

  it('forwards to the route of the tier, with its fallbacks and its parameters', async () => {
    p.resolveHeaderTierById.mockResolvedValue(tierRouting(chosen, [openai]));
    p.begin.mockResolvedValue(executionOf({ steps, tier: TIER_ID }));
    const { meta } = await p.svc.proxyRequest(p.opts());

    expect(p.resolveHeaderTierById).toHaveBeenCalledWith('agent-1', 'tenant-1', TIER_ID);
    expect(p.resolveLazy).not.toHaveBeenCalled();
    // The parameters saved for the tier apply, under the scope of a header match.
    expect(p.getModelParams).toHaveBeenCalledWith(
      'agent-1',
      `header:${TIER_ID}`,
      'mistral',
      'api_key',
      'mistral-small',
    );
    expect(p.tryForwardToProvider.mock.calls[0][0]).toMatchObject({
      provider: 'mistral',
      model: 'mistral-small',
      authType: 'api_key',
      body: masked,
      paramMergeContext: { agentId: 'agent-1', scopeKey: `header:${TIER_ID}` },
    });
    expect(meta).toMatchObject({
      model: 'mistral-small',
      provider: 'mistral',
      reason: 'header-match',
      header_tier_id: TIER_ID,
      header_tier_name: 'Private',
      header_tier_color: 'violet',
    });
    expect(meta.workflow).toMatchObject({ path: 'request>already-private:else>mask>model' });
  });

  // Good test: a custom tier outranks the model an SDK names, as a header match does.
  it('ignores the model named in the body', async () => {
    p.resolveHeaderTierById.mockResolvedValue(tierRouting(chosen));
    const body = { ...masked, model: 'gpt-4o-mini' };
    p.begin.mockResolvedValue(executionOf({ steps, tier: TIER_ID }, { body, routingBody: body }));
    const { meta } = await p.svc.proxyRequest(p.opts());

    expect(p.getModelsForAgent).not.toHaveBeenCalled();
    expect(p.tryForwardToProvider.mock.calls[0][0]).toMatchObject({ model: 'mistral-small' });
    expect(meta).toMatchObject({ model: 'mistral-small', provider: 'mistral' });
  });

  it('tries the fallbacks of the tier when its model fails', async () => {
    const down = {
      response: new Response('{"error":{"message":"down"}}', { status: 503 }),
      isGoogle: false,
      isAnthropic: false,
      isChatGpt: false,
    };
    p.tryForwardToProvider.mockResolvedValue(down);
    p.tryFallbacks.mockResolvedValue({ success: null, failures: [] });
    p.resolveHeaderTierById.mockResolvedValue(tierRouting(chosen, [openai]));
    p.begin.mockResolvedValue(executionOf({ steps, tier: TIER_ID }));
    await p.svc.proxyRequest(p.opts());

    expect(p.tryFallbacks).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(p.tryFallbacks.mock.calls[0])).toContain('gpt-4o');
  });

  // Good test: a tier without a model, without an available route, or deleted from under
  // the workflow falls through to the routing of the key, with no header match.
  it('uses the routing of the key when the tier gives no route', async () => {
    p.resolveHeaderTierById.mockResolvedValue(null);
    p.begin.mockResolvedValue(executionOf({ steps, tier: TIER_ID }));
    const headers = { 'x-manifest-tier': 'private' };
    const { meta } = await p.svc.proxyRequest(p.opts({ headers }));

    expect(p.resolveLazy).toHaveBeenCalledTimes(1);
    expect(p.resolveLazy.mock.calls[0].at(-1)).toBeUndefined();
    expect(p.resolveHeaderTier).not.toHaveBeenCalled();
    expect(meta).toMatchObject({ tier: 'standard', model: 'gpt-4o', provider: 'openai' });
    expect(meta.header_tier_id).toBeUndefined();
  });
});
