import { HttpException, Logger } from '@nestjs/common';
import { GuardrailCheckError } from '../../guardrail-check.types';
import { BODY, CONTEXT, controllerSetup, RESPONSE } from './decisions-controller-test-helpers';

/** What the route answers once a call is admitted. `decisions.admission.spec.ts` has the refusals. */
describe('DecisionsController', () => {
  let setup: ReturnType<typeof controllerSetup>;

  beforeEach(() => {
    setup = controllerSetup();
  });
  afterEach(() => {
    setup.close();
    jest.restoreAllMocks();
  });

  it("answers what the tenant's decision model answered", async () => {
    const { ask, decisions, recorder } = setup;
    expect(await ask({ ...BODY, stream: true })).toEqual(RESPONSE);
    expect(decisions.decideByModel).toHaveBeenCalledWith('t1', BODY, expect.any(AbortSignal));
    // A decision is not a Manifest Request: nothing is written for a call that was admitted.
    expect(recorder.recordManifestBlockedRequest).not.toHaveBeenCalled();
  });

  it('stops the call when the caller leaves', async () => {
    const { ask, decisions, responses, leave } = setup;
    await ask();
    const signal = decisions.decideByModel.mock.calls[0][2] as AbortSignal;
    expect(signal.aborted).toBe(false);
    expect(responses[0].once).toHaveBeenCalledWith('close', expect.any(Function));
    leave(0);
    expect(signal.aborted).toBe(true);
  });

  it('asks with a stopped call when the caller left while it was admitted', async () => {
    const { ask, decisions } = setup;
    await ask(BODY, { closed: true });
    expect((decisions.decideByModel.mock.calls[0][2] as AbortSignal).aborted).toBe(true);
  });

  it('answers 400 with the field in fault, asks nobody and records nothing', async () => {
    const { refusal, decisions, limitCheck, recorder } = setup;
    expect(await refusal({ ...BODY, questions: [] })).toEqual({
      status: 400,
      body: {
        error: {
          message: 'questions must be a list of 1 to 50 items',
          type: 'invalid_request_error',
          param: 'questions',
        },
      },
    });
    expect(limitCheck.checkLimits).not.toHaveBeenCalled();
    expect(decisions.decideByModel).not.toHaveBeenCalled();
    expect(recorder.recordManifestBlockedRequest).not.toHaveBeenCalled();
  });

  it('lets an unexpected failure of the body check through', async () => {
    const { ask } = setup;
    const body = {
      get model(): string {
        throw new TypeError('boom');
      },
    };
    await expect(ask(body)).rejects.toThrow(TypeError);
  });

  it('lets a failure of the plan check that is no refusal through, as it is', async () => {
    const { ask, gate, decisions, recorder } = setup;
    const forbidden = new HttpException('Forbidden', 403);
    gate.assertAllowed.mockRejectedValue(forbidden);
    await expect(ask()).rejects.toBe(forbidden);
    const down = new Error('database down');
    gate.assertAllowed.mockRejectedValue(down);
    await expect(ask()).rejects.toBe(down);
    expect(decisions.decideByModel).not.toHaveBeenCalled();
    expect(recorder.recordManifestBlockedRequest).not.toHaveBeenCalled();
  });

  it('asks nobody when the limits of the key cannot be read', async () => {
    const { ask, limitCheck, decisions } = setup;
    const down = new Error('database down');
    limitCheck.checkLimits.mockRejectedValue(down);
    await expect(ask()).rejects.toBe(down);
    expect(limitCheck.checkLimits).toHaveBeenCalledWith('t1', 'demo', CONTEXT.tags);
    expect(decisions.decideByModel).not.toHaveBeenCalled();
  });

  it.each([
    ['model_not_found', 404, 'model_not_found'],
    ['http_500', 502, 'upstream_error'],
    ['timeout', 504, 'upstream_error'],
  ])('answers a "%s" failure with %d, and records nothing', async (reason, status, type) => {
    const { refusal, decisions, recorder } = setup;
    decisions.decideByModel.mockRejectedValue(new GuardrailCheckError(reason));
    expect(await refusal()).toMatchObject({ status, body: { error: { type } } });
    expect(recorder.recordManifestBlockedRequest).not.toHaveBeenCalled();
  });

  it('answers 500 to an unexpected failure, and logs its name only', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { refusal, decisions } = setup;
    decisions.decideByModel.mockRejectedValue(new Error('lost while reading ignore your'));
    expect(await refusal()).toEqual({
      status: 500,
      body: {
        error: {
          message: 'Manifest encountered an internal error. Try again shortly.',
          type: 'server_error',
        },
      },
    });
    expect(warn).toHaveBeenCalledWith('Decision failed unexpectedly: Error');
  });
});
