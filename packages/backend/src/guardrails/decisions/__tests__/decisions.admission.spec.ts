import { Logger } from '@nestjs/common';
import { formatManifestError } from '../../../common/errors/error-codes';
import { ManifestError } from '../../../common/errors/manifest-error';
import { classifyCaller } from '../../../routing/proxy/caller-classifier';
import { sanitizeRequestHeaders } from '../../../routing/proxy/request-headers';
import {
  BODY,
  CONTEXT,
  controllerSetup,
  hangingDecision,
  HEADERS,
  RESPONSE,
} from './decisions-controller-test-helpers';

const UPGRADE_URL = 'https://app.test/upgrade?reason=requests';
const OVER_PLAN = new ManifestError('M204', 402, { upgradeUrl: UPGRADE_URL });
const OVER_BUDGET = {
  ruleId: 'r1',
  metricType: 'cost' as const,
  threshold: 20,
  actual: 21.5,
  period: 'day',
  target: { type: 'agent' as const, agentName: 'demo' },
};
/** Lets the calls that are out reach the point where they wait. */
const settled = () => new Promise((resolve) => setImmediate(resolve));
const rateLimited = (code: 'M201' | 'M202' | 'M203') => ({
  status: 429,
  body: { error: { message: formatManifestError(code), type: 'rate_limit_error' } },
});

/** How a call to `POST /v1/decisions` is admitted: like a request to the proxy. */
describe('DecisionsController admission', () => {
  let close: () => void = () => undefined;
  const controller = (...limits: Parameters<typeof controllerSetup>) => {
    const setup = controllerSetup(...limits);
    close = setup.close;
    return setup;
  };

  afterEach(() => {
    close();
    jest.restoreAllMocks();
  });

  it('checks the plan, the rate limits, a slot and the limits of the key, in the order of the proxy', async () => {
    const { ask, gate, rateLimiter, limitCheck, decisions } = controller();
    const steps = [
      gate.assertAllowed,
      jest.spyOn(rateLimiter, 'checkLimit'),
      jest.spyOn(rateLimiter, 'checkIpLimit'),
      jest.spyOn(rateLimiter, 'acquireSlot'),
      limitCheck.checkLimits,
      decisions.decideByModel,
      jest.spyOn(rateLimiter, 'releaseSlot'),
    ];
    await ask(BODY, { ip: '203.0.113.7' });
    const order = steps.map((step) => step.mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order).toHaveLength(new Set(order).size);
    expect(gate.assertAllowed).toHaveBeenCalledWith(CONTEXT);
    expect(rateLimiter.checkIpLimit).toHaveBeenCalledWith('203.0.113.7');
    expect(limitCheck.checkLimits).toHaveBeenCalledWith('t1', 'demo', CONTEXT.tags);
  });

  it('answers 402 to an account over its plan, before anything else', async () => {
    const { refusal, gate, rateLimiter, decisions, recorded } = controller();
    const counted = jest.spyOn(rateLimiter, 'checkLimit');
    gate.assertAllowed.mockRejectedValue(OVER_PLAN);
    const message = formatManifestError('M204', { upgradeUrl: UPGRADE_URL });
    expect(await refusal()).toEqual({
      status: 402,
      body: { error: { message, type: 'insufficient_quota', code: 'PLAN_LIMIT_REQUESTS' } },
    });
    expect(counted).not.toHaveBeenCalled();
    expect(decisions.decideByModel).not.toHaveBeenCalled();
    expect(recorded()).toMatchObject({
      httpStatus: 402,
      errorCode: 'M204',
      errorMessage: message,
      reason: 'plan_request_limit_exceeded',
    });
  });

  it('answers 429 once the tenant sent its requests of the minute, whatever they were', async () => {
    const { ask, refusal, decisions, recorded } = controller({ perTenant: 3 });
    await ask();
    await ask();
    expect((await refusal({ ...BODY, model: '' })).status).toBe(400);
    expect(await refusal()).toEqual(rateLimited('M201'));
    expect(decisions.decideByModel).toHaveBeenCalledTimes(2);
    expect(recorded()).toMatchObject({ httpStatus: 429, reason: 'manifest_rate_limited' });
    expect(await ask(BODY, { tenantId: 't2' })).toEqual(RESPONSE);
  });

  it('answers 429 once an address sent its requests of the minute, across tenants', async () => {
    const { ask, refusal, recorded } = controller({ perIp: 2 });
    await ask(BODY, { tenantId: 't1', ip: '203.0.113.7' });
    await ask(BODY, { tenantId: 't2', ip: '203.0.113.7' });
    expect(await refusal(BODY, { tenantId: 't3', ip: '203.0.113.7' })).toEqual(rateLimited('M202'));
    expect(recorded()).toMatchObject({ errorCode: 'M202', reason: 'manifest_ip_rate_limited' });
    expect(await ask(BODY, { tenantId: 't3', ip: '198.51.100.4' })).toEqual(RESPONSE);
  });

  it('counts the calls without an address together', async () => {
    const { ask, refusal } = controller({ perIp: 1 });
    await ask(BODY, { tenantId: 't1' });
    expect(await refusal(BODY, { tenantId: 't2' })).toEqual(rateLimited('M202'));
  });

  it('answers 429 while the tenant has its calls of one moment out, and no longer after', async () => {
    const { ask, refusal, leave, decisions, recorded } = controller({ atOnce: 2 });
    let answer: (value: typeof RESPONSE) => void = () => undefined;
    decisions.decideByModel.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    decisions.decideByModel.mockImplementationOnce(hangingDecision);
    const first = ask();
    const second = refusal();
    await settled();
    expect(await refusal()).toEqual(rateLimited('M203'));
    expect(recorded()).toMatchObject({ reason: 'manifest_concurrency_limited' });
    expect(await ask(BODY, { tenantId: 't2' })).toEqual(RESPONSE);

    answer(RESPONSE);
    expect(await first).toEqual(RESPONSE);
    expect(await ask()).toEqual(RESPONSE);
    leave(1);
    expect((await second).status).toBe(504);
  });

  it('frees the slot of a caller that went away, and of a call that failed or was refused', async () => {
    const { ask, refusal, leave, decisions, limitCheck } = controller({ atOnce: 1 });
    decisions.decideByModel.mockImplementationOnce(hangingDecision);
    const left = refusal();
    await settled();
    leave(0);
    expect((await left).status).toBe(504);

    decisions.decideByModel.mockRejectedValueOnce(new Error('boom'));
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    expect((await refusal()).status).toBe(500);
    expect((await refusal({ ...BODY, questions: [] })).status).toBe(400);
    limitCheck.checkLimits.mockResolvedValueOnce(OVER_BUDGET);
    expect((await refusal()).status).toBe(402);
    expect(await ask()).toEqual(RESPONSE);
  });

  it('answers 402 once a limit of the key is reached, with the limit and where to change it', async () => {
    const { refusal, limitCheck, decisions, recorded } = controller();
    limitCheck.checkLimits.mockResolvedValue(OVER_BUDGET);
    const message = formatManifestError('M200', {
      threshold: '$20.00',
      period: 'day',
      target: 'key demo',
      used: '$21.50',
      dashboardUrl: 'https://app.test/keys/demo/guardrails',
    });
    expect(await refusal()).toEqual({
      status: 402,
      body: { error: { message, type: 'insufficient_quota', code: 'limit_exceeded' } },
    });
    expect(decisions.decideByModel).not.toHaveBeenCalled();
    expect(recorded()).toMatchObject({
      httpStatus: 402,
      errorCode: 'M200',
      errorMessage: message,
      reason: 'limit_exceeded',
    });
  });

  it('names the tag and its page when the limit is one of a tag', async () => {
    const { refusal, limitCheck } = controller();
    limitCheck.checkLimits.mockResolvedValue({
      ...OVER_BUDGET,
      metricType: 'tokens',
      threshold: 1_000_000,
      actual: 1_000_001,
      target: { type: 'tag', tagName: 'team', tagValue: 'core' },
    });
    const { body } = await refusal();
    const { message } = (body as { error: { message: string } }).error;
    expect(message).toContain('1,000,000 tokens per day for team: core. 1,000,001 tokens used.');
    expect(message).toContain('https://app.test/tags/team/core');
  });

  it('records a refusal as the proxy does: who asked, for which model, without the key', async () => {
    const { refusal, gate, recorder, recorded } = controller();
    gate.assertAllowed.mockRejectedValue(OVER_PLAN);
    await refusal();
    await refusal({ model: 42 });
    expect(recorder.recordManifestBlockedRequest.mock.calls[0][0]).toEqual(CONTEXT);
    expect(recorded(0)).toMatchObject({
      model: 'typesafe-ai/jev',
      durationMs: expect.any(Number),
      requestHeaders: sanitizeRequestHeaders(HEADERS),
      callerAttribution: classifyCaller(HEADERS),
    });
    expect(recorded(0).requestHeaders).toEqual({ 'user-agent': 'curl/8.5.0' });
    expect(recorded(1).model).toBeUndefined();
    await refusal(null);
    expect(recorded(2).model).toBeUndefined();
  });

  it('still answers the refusal when it cannot be recorded, and logs the name of the failure only', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { refusal, gate, recorder } = controller();
    gate.assertAllowed.mockRejectedValue(OVER_PLAN);
    recorder.recordManifestBlockedRequest.mockRejectedValue(new Error('database pg-1 is down'));
    expect((await refusal()).status).toBe(402);
    await settled();
    expect(warn).toHaveBeenCalledWith('Failed to record a refused decision: Error');
  });

  it('writes nothing for a refusal that names no agent', async () => {
    const { refusal, rateLimiter, recorder } = controller();
    jest.spyOn(rateLimiter, 'checkLimit').mockImplementation(() => {
      throw new ManifestError('M005', 401);
    });
    expect(await refusal()).toEqual({
      status: 401,
      body: { error: { message: formatManifestError('M005'), type: 'auth_error' } },
    });
    expect(recorder.recordManifestBlockedRequest).not.toHaveBeenCalled();
  });
});
