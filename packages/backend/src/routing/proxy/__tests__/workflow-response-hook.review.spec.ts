import { createDecisionNode, WORKFLOW_REVIEW_HEADER } from 'manifest-shared';
import type { WorkflowExecution } from '../workflow-runtime.service';
import { HELD_MAX_CHARS, attachWorkflowToResponse } from '../workflow-response-hook';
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

const OUTCOME = 'X-Manifest-Workflow-Outcome';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ask = createDecisionNode('ask');

describe('an answer a step holds for a person', () => {
  const checkAnswer = jest.fn();
  const finish = jest.fn();
  const keepForReview = jest.fn();
  const runtime = { checkAnswer, finish, keepForReview };
  const attach = (res: FakeResponse, execution: WorkflowExecution) =>
    attachWorkflowToResponse(res.asExpress, execution, runtime, 'chat_completions');
  /** The step stops the answer: held for a person (`review`), or refused (`blocked`). */
  const stop = (outcome: 'review' | 'blocked') =>
    checkAnswer.mockImplementation(async (execution: WorkflowExecution) => {
      Object.assign(execution.walk.result, {
        outcome,
        blocked: { nodeId: 'ask', message: 'Held.' },
      });
      return 'Held.';
    });
  const reviewId = (res: FakeResponse) => res.getHeader(WORKFLOW_REVIEW_HEADER);

  beforeEach(() => {
    jest.resetAllMocks();
    checkAnswer.mockResolvedValue(null);
    keepForReview.mockResolvedValue(true);
  });

  // Good test: the id the caller is given must lead to the answer that was kept under it.
  it('keeps the answer under the id it announces, and sends the message of the step', async () => {
    const res = new FakeResponse();
    const execution = executionOf(ask);
    stop('review');
    attach(res, execution);
    const id = reviewId(res);
    expect(id).toMatch(UUID);

    const body = jsonAnswer('chat_completions', 'the answer');
    res.json(body);
    await settle();
    expect(keepForReview).toHaveBeenCalledTimes(1);
    expect(keepForReview).toHaveBeenCalledWith(execution, id, 'chat_completions', {
      format: 'json',
      body,
    });
    expect(reviewId(res)).toBe(id);
    expect(res.getHeader(OUTCOME)).toBe('review');
    expect(JSON.stringify(res.bodies)).toContain('Held.');
    expect(JSON.stringify(res.bodies)).not.toContain('the answer');
  });

  // Good test: a person reads the real values, while the caller got none of them.
  it('keeps the answer with its values put back, and counts none as restored', async () => {
    const res = new FakeResponse();
    const execution = executionOf(ask, restore);
    stop('review');
    attach(res, execution);
    const body = jsonAnswer('chat_completions', 'mail [EMAIL_1]');
    res.json(body);
    await settle();
    const kept = keepForReview.mock.calls[0][3];
    expect(JSON.stringify(kept.body)).toContain('jane@acme.com');
    expect(JSON.stringify(body)).toContain('[EMAIL_1]');
    res.emit('close');
    expect(finish).toHaveBeenCalledWith(execution, 0);
  });

  it('keeps a held stream as its events, values put back', async () => {
    const res = eventStream();
    const execution = executionOf(ask, restore);
    stop('review');
    attach(res, execution);
    res.end(deltas('chat_completions', 'mail [EMAIL_1]'));
    await settle();
    const kept = keepForReview.mock.calls[0][3];
    expect(kept.format).toBe('stream');
    expect(kept.events).toContain('jane@acme.com');
    expect(res.sent).toContain('Held.');
    expect(res.sent).not.toContain('jane@acme.com');
  });

  it('gives a stream without a Restore step to the review as it came', async () => {
    const res = eventStream();
    stop('review');
    attach(res, executionOf(ask));
    const raw = deltas('chat_completions', 'hello');
    res.end(raw);
    await settle();
    expect(keepForReview.mock.calls[0][3]).toEqual({ format: 'stream', events: raw });
  });

  it.each([
    ['an answer that is let out', null],
    ['an answer that is refused, not held', 'blocked' as const],
  ])('announces no review for %s', async (_, outcome) => {
    const res = new FakeResponse();
    if (outcome) stop(outcome);
    attach(res, executionOf(ask));
    expect(reviewId(res)).toMatch(UUID);
    res.json(jsonAnswer('chat_completions', 'hello'));
    await settle();
    expect(keepForReview).not.toHaveBeenCalled();
    expect(reviewId(res)).toBeUndefined();
    expect(res.getHeader(OUTCOME)).toBeUndefined();
  });

  // Good test: an id that leads nowhere is worse than none; the answer is still stopped.
  it.each([
    ['is not kept', () => keepForReview.mockResolvedValue(false)],
    ['cannot be kept', () => keepForReview.mockRejectedValue(new Error('down'))],
  ])('announces no review for an answer that %s, and still stops it', async (_, fail) => {
    const res = new FakeResponse();
    stop('review');
    fail();
    attach(res, executionOf(ask));
    res.json(jsonAnswer('chat_completions', 'the answer'));
    await settle();
    expect(reviewId(res)).toBeUndefined();
    expect(res.getHeader(OUTCOME)).toBe('review');
    expect(JSON.stringify(res.bodies)).toContain('Held.');
    expect(JSON.stringify(res.bodies)).not.toContain('the answer');
  });

  it('announces no review when no step after the model can hold an answer', async () => {
    const res = new FakeResponse();
    stop('review');
    attach(res, executionOf(guard));
    expect(reviewId(res)).toBeUndefined();
    res.json(jsonAnswer('chat_completions', 'hello'));
    await settle();
    expect(keepForReview).not.toHaveBeenCalled();
    expect(res.getHeader(OUTCOME)).toBe('review');
  });

  it('announces no review on a response whose headers are already out', async () => {
    const res = new FakeResponse();
    res.headersSent = true;
    stop('review');
    attach(res, executionOf(ask));
    res.json(jsonAnswer('chat_completions', 'hello'));
    await settle();
    expect(reviewId(res)).toBeUndefined();
    expect(keepForReview).not.toHaveBeenCalled();
  });

  // A stream sent its headers before its answer was known: the id stays, `GET /v1/reviews/:id` tells.
  it('cannot take back the id of a stream whose headers are out', async () => {
    const res = eventStream();
    attach(res, executionOf(ask));
    const id = reviewId(res);
    res.headersSent = true;
    res.end(deltas('chat_completions', 'hello'));
    await settle();
    expect(res.sent).toContain('hello');
    expect(reviewId(res)).toBe(id);
  });

  it.each([
    ['an error of the provider', (res: FakeResponse) => void (res.statusCode = 500), {}],
    ['a message of Manifest itself', () => undefined, { ownAnswer: true }],
  ])('announces no review for %s', async (_, prepare, over) => {
    const res = new FakeResponse();
    attach(res, { ...executionOf(ask), ...over });
    prepare(res);
    res.json({ error: { message: 'no' } });
    await settle();
    expect(checkAnswer).not.toHaveBeenCalled();
    expect(reviewId(res)).toBeUndefined();
  });

  it('announces no review for a stream too long to be checked', async () => {
    const res = eventStream();
    attach(res, executionOf(ask));
    res.write('x'.repeat(HELD_MAX_CHARS + 1));
    await settle();
    expect(reviewId(res)).toBeUndefined();
    expect(keepForReview).not.toHaveBeenCalled();
  });
});
