import { readAnswerText, readStreamAnswerText } from '../../workflow/workflow-answer';
import type { WorkflowExecution } from '../workflow-runtime.service';
import { attachWorkflowToResponse, withheldAnswer } from '../workflow-response-hook';
import type { ProxyApiMode } from '../proxy-types';
import {
  API_MODES,
  deltas,
  eventStream,
  executionOf,
  FakeResponse,
  guard,
  jsonAnswer,
  restore,
  settle,
} from './workflow-response-hook.helpers';

const BLOCKED_BY = 'X-Manifest-Workflow-Blocked-By';

describe('an answer held for the guardrails placed after the model', () => {
  const checkAnswer = jest.fn();
  const finish = jest.fn();
  const runtime = { checkAnswer, finish, keepForReview: jest.fn() };
  const attach = (
    res: FakeResponse,
    execution: WorkflowExecution,
    apiMode: ProxyApiMode = 'chat_completions',
  ) => attachWorkflowToResponse(res.asExpress, execution, runtime, apiMode);
  const blockWith = (message: string) =>
    checkAnswer.mockImplementation(async (execution: WorkflowExecution) => {
      execution.walk.result.blocked = { nodeId: 'guard', message };
      return message;
    });

  beforeEach(() => {
    jest.resetAllMocks();
    checkAnswer.mockResolvedValue(null);
  });

  describe.each(API_MODES)('in the %s format', (apiMode) => {
    it('sends a JSON answer only once it is checked', async () => {
      const res = new FakeResponse();
      const execution = executionOf(guard);
      let allow: (blocked: null) => void = () => undefined;
      checkAnswer.mockReturnValue(new Promise((resolve) => (allow = resolve)));
      attach(res, execution, apiMode);

      const body = jsonAnswer(apiMode, 'hello');
      expect(res.json(body)).toBe(res);
      await settle();
      expect(checkAnswer).toHaveBeenCalledWith(execution, 'hello', expect.any(AbortSignal));
      expect(res.bodies).toEqual([]);

      allow(null);
      await settle();
      expect(res.bodies).toEqual([body]);
      expect(res.ends).toBe(1);
      expect(res.getHeader(BLOCKED_BY)).toBeUndefined();
    });

    it('replaces a JSON answer that is stopped', async () => {
      const res = new FakeResponse();
      blockWith('Withheld.');
      attach(res, executionOf(guard), apiMode);
      res.json(jsonAnswer(apiMode, 'the secret'));
      await settle();
      expect(readAnswerText(res.bodies[0], apiMode)).toBe('Withheld.');
      expect(res.bodies[0]).toMatchObject({ id: 'x' });
      expect(res.sent).not.toContain('the secret');
      expect(res.getHeader(BLOCKED_BY)).toBe('guard');
      expect(res.getHeader('X-Manifest-Workflow-Outcome')).toBeUndefined();
    });

    it('restores a JSON answer after the check, in a copy', async () => {
      const res = new FakeResponse();
      const execution = executionOf(guard, restore);
      attach(res, execution, apiMode);
      const body = jsonAnswer(apiMode, 'to [EMAIL_1]');
      res.json(body);
      await settle();
      expect(checkAnswer).toHaveBeenCalledWith(execution, 'to [EMAIL_1]', expect.any(AbortSignal));
      expect(readAnswerText(res.bodies[0], apiMode)).toBe('to jane@acme.com');
      expect(readAnswerText(body, apiMode)).toBe('to [EMAIL_1]');
      res.emit('close');
      expect(finish).toHaveBeenCalledWith(execution, 1);
    });

    it('holds every chunk of a stream, then sends the same bytes', async () => {
      const res = eventStream();
      const execution = executionOf(guard);
      attach(res, execution, apiMode);
      const raw = Buffer.from(deltas(apiMode, 'caf', 'é ', 'au lait'));
      for (const byte of raw) expect(res.write(Buffer.from([byte]))).toBe(true);
      expect(res.sent).toBe('');
      res.end();
      await settle();
      expect(checkAnswer).toHaveBeenCalledWith(execution, 'café au lait', expect.any(AbortSignal));
      expect(res.sent).toBe(raw.toString());
      expect(res.ends).toBe(1);
    });

    it('replaces a stream that is stopped with a whole one', async () => {
      const res = eventStream();
      blockWith('Withheld.');
      attach(res, executionOf(guard, restore), apiMode);
      res.write(deltas(apiMode, 'the sec', 'ret'));
      res.end();
      await settle();
      expect(readStreamAnswerText(res.sent, apiMode)).toBe('Withheld.');
      expect(res.sent).not.toContain('the sec');
      expect(res.getHeader(BLOCKED_BY)).toBe('guard');
    });

    it('restores a stream after the check, a placeholder cut in two included', async () => {
      const res = eventStream();
      const execution = executionOf(restore, guard);
      attach(res, execution, apiMode);
      res.write(deltas(apiMode, 'to [EMA', 'IL_1] now'));
      res.end();
      await settle();
      expect(readStreamAnswerText(res.sent, apiMode)).toBe('to jane@acme.com now');
      res.emit('close');
      expect(finish).toHaveBeenCalledWith(execution, 1);
    });
  });

  it('reads the chunk given to end, and a last event without a blank line', async () => {
    const res = eventStream();
    attach(res, executionOf(guard));
    res.write(deltas('chat_completions', 'one '));
    res.end(deltas('chat_completions', 'two').trimEnd());
    await settle();
    expect(checkAnswer.mock.calls[0][1]).toBe('one two');
    expect(res.sent).toContain('two');
  });

  it('checks an empty stream, and ignores a callback given to end', async () => {
    const res = eventStream();
    attach(res, executionOf(guard));
    res.end(() => undefined);
    await settle();
    expect(checkAnswer.mock.calls[0][1]).toBe('');
    expect(res).toMatchObject({ sent: '', ends: 1 });
  });

  it.each([null, 'plain', undefined])(
    'sends a JSON body that is not an object: %p',
    async (body) => {
      const res = new FakeResponse();
      attach(res, executionOf(guard, restore));
      res.json(body);
      await settle();
      expect(checkAnswer.mock.calls[0][1]).toBe('');
      expect(res.bodies).toEqual([body]);
    },
  );

  it('says when an answer is held for a review', async () => {
    const res = new FakeResponse();
    checkAnswer.mockImplementation(async (execution: WorkflowExecution) => {
      execution.walk.result.outcome = 'review';
      execution.walk.result.blocked = { nodeId: 'guard', message: 'A person will look.' };
      return 'A person will look.';
    });
    attach(res, executionOf(guard));
    res.json(jsonAnswer('chat_completions', 'maybe'));
    await settle();
    expect(readAnswerText(res.bodies[0], 'chat_completions')).toBe('A person will look.');
    expect(res.getHeader(BLOCKED_BY)).toBe('guard');
    expect(res.getHeader('X-Manifest-Workflow-Outcome')).toBe('review');
  });

  it('does not touch the headers once they are sent', async () => {
    const res = eventStream();
    res.headersSent = true;
    blockWith('Withheld.');
    attach(res, executionOf(guard));
    res.end(deltas('chat_completions', 'x'));
    await settle();
    expect(res.sent).toContain('Withheld.');
    expect(res.getHeader(BLOCKED_BY)).toBeUndefined();
  });

  it('lets a provider error out unchecked', async () => {
    const json = new FakeResponse();
    json.statusCode = 400;
    attach(json, executionOf(guard));
    json.json({ error: { message: 'bad request' } });
    const stream = eventStream();
    stream.statusCode = 502;
    attach(stream, executionOf(guard));
    stream.end('data: {"error":{}}\n\n');
    await settle();
    expect(json.bodies).toEqual([{ error: { message: 'bad request' } }]);
    expect(stream.sent).toBe('data: {"error":{}}\n\n');
    expect(checkAnswer).not.toHaveBeenCalled();
  });

  it('keeps the answer back when the check itself breaks', async () => {
    const res = new FakeResponse();
    const execution = executionOf(guard);
    checkAnswer.mockRejectedValue(new Error('boom'));
    attach(res, execution);
    res.json(jsonAnswer('chat_completions', 'hello'));
    await settle();
    expect(res.sent).toContain('could not be checked');
    expect(res.sent).not.toContain('hello');
    expect(res.getHeader(BLOCKED_BY)).toBeUndefined();
    // Good test: the run says the workflow broke, so the request is recorded as M206, not as a
    // refusal a step decided.
    expect(execution.walk.result).toMatchObject({ outcome: 'error', error: 'answer_check_failed' });
    expect(await withheldAnswer(execution)).toEqual({
      errorCode: 'M206',
      errorMessage: 'This answer could not be checked by a guardrail, so it was stopped.',
    });
  });

  it('leaves what is neither JSON nor a stream alone', () => {
    const res = new FakeResponse();
    attach(res, executionOf(guard));
    res.write('plain ');
    res.end('text');
    expect(res.sent).toBe('plain text');
    expect(checkAnswer).not.toHaveBeenCalled();
  });

  it('sends nothing to a caller who left during the check', async () => {
    const res = eventStream();
    const execution = executionOf(guard);
    let allow: (blocked: null) => void = () => undefined;
    checkAnswer.mockReturnValue(new Promise((resolve) => (allow = resolve)));
    attach(res, execution);
    res.end(deltas('chat_completions', 'x'));
    res.destroyed = true;
    res.emit('close');
    allow(null);
    await settle();
    expect(res).toMatchObject({ sent: '', ends: 0 });
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it('does not ask a guardrail about an answer nobody waits for', async () => {
    const res = eventStream();
    attach(res, executionOf(guard));
    res.write(deltas('chat_completions', 'x'));
    res.destroyed = true;
    res.end();
    await settle();
    expect(checkAnswer).not.toHaveBeenCalled();
  });

  it('answers once when the proxy ends the response again during the check', async () => {
    const res = eventStream();
    attach(res, executionOf(guard));
    const raw = deltas('chat_completions', 'x');
    res.end(raw);
    // The error path of the proxy sees a response that is not ended yet.
    expect(res.writableEnded).toBe(false);
    expect(res.write('data: late\n\n')).toBe(true);
    res.json({ late: true });
    res.end();
    await settle();
    expect(checkAnswer).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ sent: raw, ends: 1, bodies: [] });
  });
});
