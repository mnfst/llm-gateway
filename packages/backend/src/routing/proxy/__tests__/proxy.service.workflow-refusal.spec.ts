import { formatManifestError } from '../../../common/errors/error-codes';
import { answerOf, executionOf, step, user, workflowProxy } from './proxy.service.workflow.helpers';

describe('ProxyService with a workflow that stops the request', () => {
  let p: ReturnType<typeof workflowProxy>;
  beforeEach(() => {
    p = workflowProxy();
  });

  const blocked = () =>
    executionOf({
      outcome: 'blocked',
      blocked: { nodeId: 'secrets', message: 'This request holds a secret.' },
      steps: [step('request', 'start', 'next'), step('secrets', 'guard', null)],
      metadata: { team: 'legal' },
      masked: 0,
    });

  it.each([
    ['a JSON answer', false, 'application/json'],
    ['a stream', true, 'text/event-stream'],
  ])('answers the message of the step as %s, and calls no provider', async (_, stream, type) => {
    p.begin.mockResolvedValue(blocked());
    const result = await p.svc.proxyRequest(
      p.opts({ body: { ...user('my key is sk-123'), stream } }),
    );

    expect(result.forward.response.status).toBe(200);
    expect(result.forward.response.headers.get('content-type')).toBe(type);
    expect(await answerOf(result.forward.response)).toBe('This request holds a secret.');
    expect(p.resolve).not.toHaveBeenCalled();
    expect(p.tryForwardToProvider).not.toHaveBeenCalled();
    expect(p.tryFallbacks).not.toHaveBeenCalled();
  });

  it('marks the refusal M205 and says which step refused, for the headers and the record', async () => {
    const execution = blocked();
    p.begin.mockResolvedValue(execution);
    const { meta } = await p.svc.proxyRequest(p.opts());

    expect(meta).toMatchObject({
      model: 'manifest',
      provider: 'manifest',
      reason: 'guardrail_blocked',
      response_mode: 'buffered',
      manifest_error_code: 'M205',
      manifest_error_message: 'This request holds a secret.',
    });
    expect(meta.workflow).toEqual({
      path: 'request>secrets',
      metadata: { team: 'legal' },
      masked: 0,
      blockedBy: 'secrets',
      review: false,
    });
    // The controller ties the run to the response, so it is recorded once it is out.
    expect(p.onWorkflow).toHaveBeenCalledTimes(1);
    expect(p.onWorkflow).toHaveBeenCalledWith(execution);
  });

  it('marks a request held for a person as a review, not a refusal', async () => {
    p.begin.mockResolvedValue(
      executionOf({
        outcome: 'review',
        blocked: { nodeId: 'hold', message: 'A person will look at this request.' },
        steps: [step('request', 'start', 'next'), step('risky', 'decision', 'unsure')],
      }),
    );
    const result = await p.svc.proxyRequest(p.opts());
    expect(await answerOf(result.forward.response)).toBe('A person will look at this request.');
    expect(result.meta.workflow).toMatchObject({ blockedBy: 'hold', review: true });
    expect(result.meta.manifest_error_code).toBe('M205');
    expect(p.tryForwardToProvider).not.toHaveBeenCalled();
  });

  it('answers the text of M205 for a step that refused without a message of its own', async () => {
    p.begin.mockResolvedValue(
      executionOf({ outcome: 'blocked', blocked: null, steps: [step('request', 'start', 'next')] }),
    );
    const result = await p.svc.proxyRequest(p.opts());
    const message = formatManifestError('M205');
    expect(message).toContain("A step of this key's workflow stopped this request.");
    expect(await answerOf(result.forward.response)).toBe(message);
    expect(result.meta).toMatchObject({ manifest_error_code: 'M205', reason: 'guardrail_blocked' });
  });

  // Good test: why a workflow could not run names its steps; that stays in its run, for the
  // dashboard, and the caller only learns that the request was stopped.
  it.each([
    ['says why', 'The "yes" branch of "Decision" is not connected.'],
    ['has no reason to give', null],
  ])('stops a request whose workflow could not run and %s, as M206', async (_, error) => {
    p.begin.mockResolvedValue(
      executionOf({ outcome: 'error', error, steps: [step('request', 'start', 'next')] }),
    );
    const result = await p.svc.proxyRequest(p.opts());

    const message = formatManifestError('M206');
    expect(message).toContain("This key's workflow could not run, so the request was stopped.");
    expect(message).not.toContain('Decision');
    expect(await answerOf(result.forward.response)).toBe(message);
    expect(result.meta).toMatchObject({
      reason: 'workflow_failed',
      manifest_error_code: 'M206',
      manifest_error_message: message,
    });
    expect(result.meta.workflow).toEqual({
      path: 'request',
      metadata: {},
      masked: 0,
      blockedBy: undefined,
      review: false,
    });
    expect(p.tryForwardToProvider).not.toHaveBeenCalled();
  });
});
