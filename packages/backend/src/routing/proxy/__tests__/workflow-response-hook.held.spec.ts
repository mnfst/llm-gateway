import { readStreamAnswerText } from '../../workflow/workflow-answer';
import type { WorkflowExecution } from '../workflow-runtime.service';
import {
  ANSWER_TOO_LONG,
  HEARTBEAT_MS,
  HELD_MAX_CHARS,
  attachWorkflowToResponse,
  withheldAnswer,
} from '../workflow-response-hook';
import {
  deltas,
  eventStream,
  executionOf,
  FakeResponse,
  guard,
  jsonAnswer,
  restore,
  settle,
} from './workflow-response-hook.helpers';

const HEARTBEAT = ': checking the answer\n\n';

describe('an answer while it is held', () => {
  const checkAnswer = jest.fn();
  const finish = jest.fn();
  const runtime = { checkAnswer, finish, keepForReview: jest.fn() };
  const attach = (res: FakeResponse, execution: WorkflowExecution) =>
    attachWorkflowToResponse(res.asExpress, execution, runtime, 'chat_completions');
  /** A check that waits until the test lets the answer out. */
  const pendingCheck = () => {
    let allow: (blocked: string | null) => void = () => undefined;
    checkAnswer.mockReturnValue(new Promise((resolve) => (allow = resolve)));
    return (blocked: string | null = null) => allow(blocked);
  };

  beforeEach(() => {
    jest.resetAllMocks();
    checkAnswer.mockResolvedValue(null);
  });
  afterEach(() => jest.useRealTimers());

  // Good test: a guardrail must not go on reading an answer nobody waits for.
  it('stops the checks when the caller goes away', async () => {
    const res = eventStream();
    pendingCheck();
    attach(res, executionOf(guard));
    res.end(deltas('chat_completions', 'x'));
    await settle();
    const signal = checkAnswer.mock.calls[0][2] as AbortSignal;
    expect(signal.aborted).toBe(false);
    res.emit('close');
    expect(signal.aborted).toBe(true);
  });

  // Good test: a proxy on the way closes a connection that stays silent while a guardrail reads.
  it('sends a comment now and then while a stream is held, and none once it is out', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick'] });
    const res = eventStream();
    const allow = pendingCheck();
    attach(res, executionOf(guard));
    const raw = deltas('chat_completions', 'one ', 'two');
    res.write(raw);
    expect(res.sent).toBe('');
    jest.advanceTimersByTime(HEARTBEAT_MS);
    expect(res.sent).toBe(HEARTBEAT);
    res.end();
    jest.advanceTimersByTime(HEARTBEAT_MS);
    expect(res.sent).toBe(HEARTBEAT + HEARTBEAT);

    allow();
    await settle();
    expect(res.sent).toBe(HEARTBEAT + HEARTBEAT + raw);
    expect(readStreamAnswerText(res.sent, 'chat_completions')).toBe('one two');
    jest.advanceTimersByTime(HEARTBEAT_MS * 3);
    expect(res).toMatchObject({ sent: HEARTBEAT + HEARTBEAT + raw, ends: 1 });
  });

  it('sends no comment to a caller who left, and none after the response closed', () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick'] });
    const gone = eventStream();
    attach(gone, executionOf(guard));
    gone.write(deltas('chat_completions', 'x'));
    gone.destroyed = true;
    jest.advanceTimersByTime(HEARTBEAT_MS);
    expect(gone.sent).toBe('');

    const closed = eventStream();
    attach(closed, executionOf(guard));
    closed.write(deltas('chat_completions', 'x'));
    closed.emit('close');
    jest.advanceTimersByTime(HEARTBEAT_MS * 2);
    expect(closed.sent).toBe('');
  });

  // Good test: an answer is held in memory; one without an end must not grow there, and must
  // not go out unchecked either.
  it('replaces a stream longer than what is held, without asking a guardrail', async () => {
    const res = eventStream();
    const execution = executionOf(guard, restore);
    attach(res, execution);
    res.write(deltas('chat_completions', 'the secret'));
    expect(res.write('x'.repeat(HELD_MAX_CHARS))).toBe(true);
    expect(res.write(deltas('chat_completions', 'more'))).toBe(true);
    res.end();
    await settle();

    expect(checkAnswer).not.toHaveBeenCalled();
    expect(readStreamAnswerText(res.sent, 'chat_completions')).toBe(ANSWER_TOO_LONG);
    expect(res.sent).not.toContain('the secret');
    expect(res.ends).toBe(1);
    expect(execution.walk.result).toMatchObject({ outcome: 'error', error: 'answer_too_long' });
    expect(await withheldAnswer(execution)).toEqual({
      errorCode: 'M206',
      errorMessage: ANSWER_TOO_LONG,
    });
  });

  it('holds a stream of exactly the most it keeps', async () => {
    const res = eventStream();
    const execution = executionOf(guard);
    attach(res, execution);
    res.write('x'.repeat(HELD_MAX_CHARS));
    res.end();
    await settle();
    expect(checkAnswer).toHaveBeenCalledTimes(1);
    expect(res.sent).toHaveLength(HELD_MAX_CHARS);
    expect(execution.walk.result.outcome).toBe('model');
  });

  it('tells the writer of a held chunk that it was taken, as a real write would', async () => {
    const res = eventStream();
    pendingCheck();
    attach(res, executionOf(guard));
    const write = res.asExpress.write.bind(res.asExpress) as (...args: unknown[]) => boolean;
    const held = jest.fn();
    const encoded = jest.fn();
    const late = jest.fn();
    expect(write(deltas('chat_completions', 'a'), held)).toBe(true);
    expect(write(deltas('chat_completions', 'b'), 'utf8', encoded)).toBe(true);
    expect(held).not.toHaveBeenCalled();
    res.end();
    expect(write('data: late\n\n', late)).toBe(true);
    await settle();
    expect([held, encoded, late].map((callback) => callback.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('says on the execution when the caller has its answer', async () => {
    const res = new FakeResponse();
    const execution = executionOf(guard);
    const allow = pendingCheck();
    attach(res, execution);
    expect(execution.answered).toBeUndefined();
    const body = jsonAnswer('chat_completions', 'hello');
    res.json(body);
    let answered = false;
    void execution.answered?.then(() => (answered = true));
    await settle();
    expect(answered).toBe(false);
    allow();
    await execution.answered;
    expect(res.bodies).toEqual([body]);
    expect(await withheldAnswer(execution)).toBeUndefined();
  });

  // Good test: "no provider connected" is Manifest speaking: a step must not replace it.
  it('lets a message of Manifest itself out unchecked', async () => {
    const res = new FakeResponse();
    const execution = { ...executionOf(guard), ownAnswer: true };
    attach(res, execution);
    const body = jsonAnswer('chat_completions', 'No provider connected.');
    res.json(body);
    await settle();
    expect(checkAnswer).not.toHaveBeenCalled();
    expect(res.bodies).toEqual([body]);
  });

  // Good test: nothing unchecked goes out, also when the answer cannot be sent as it should.
  it('drops the response when the answer cannot be sent', async () => {
    const res = new FakeResponse();
    jest.spyOn(res, 'json').mockImplementation(() => {
      throw new Error('socket');
    });
    const execution = executionOf(guard);
    attach(res, execution);
    res.asExpress.json(jsonAnswer('chat_completions', 'hello'));
    await execution.answered;
    expect(res).toMatchObject({ destroyed: true, sent: '' });

    const gone = new FakeResponse();
    const destroy = jest.spyOn(gone, 'destroy');
    jest.spyOn(gone, 'json').mockImplementation(() => {
      gone.destroyed = true;
      throw new Error('socket');
    });
    const other = executionOf(guard);
    attach(gone, other);
    gone.asExpress.json(jsonAnswer('chat_completions', 'hello'));
    await other.answered;
    expect(destroy).not.toHaveBeenCalled();
  });
});

describe('withheldAnswer', () => {
  it('has nothing to say about a request without a workflow, or an answer that went out', async () => {
    expect(await withheldAnswer(undefined)).toBeUndefined();
    expect(await withheldAnswer(executionOf(guard))).toBeUndefined();
  });

  it.each(['blocked', 'review'] as const)(
    'gives what the caller got in place of an answer that was %s',
    async (outcome) => {
      const execution = executionOf(guard);
      Object.assign(execution.walk.result, {
        outcome,
        blocked: { nodeId: 'guard', message: 'Withheld.' },
      });
      expect(await withheldAnswer(execution)).toEqual({
        errorCode: 'M205',
        errorMessage: 'Withheld.',
      });
    },
  );

  it('waits for the steps placed after the model, and names no step that left no message', async () => {
    const execution = executionOf(guard);
    let done: () => void = () => undefined;
    execution.answered = new Promise<void>((resolve) => (done = resolve));
    const withheld = withheldAnswer(execution);
    execution.walk.result.outcome = 'blocked';
    done();
    expect(await withheld).toEqual({
      errorCode: 'M205',
      errorMessage: 'This answer could not be checked by a guardrail, so it was stopped.',
    });
  });
});
