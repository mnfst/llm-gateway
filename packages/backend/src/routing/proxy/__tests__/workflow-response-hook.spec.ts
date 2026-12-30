import express from 'express';
import request from 'supertest';
import { readAnswerText, readStreamAnswerText } from '../../workflow/workflow-answer';
import { attachWorkflowToResponse } from '../workflow-response-hook';
import type { WorkflowExecution } from '../workflow-runtime.service';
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

describe('attachWorkflowToResponse', () => {
  const checkAnswer = jest.fn();
  const finish = jest.fn();
  const runtime = { checkAnswer, finish, keepForReview: jest.fn() };

  beforeEach(() => jest.resetAllMocks());

  it('changes nothing without a step on the answer, and records the run once', () => {
    const res = new FakeResponse();
    const execution = executionOf();
    attachWorkflowToResponse(res.asExpress, execution, runtime, 'chat_completions');
    const body = jsonAnswer('chat_completions', '[EMAIL_1]');
    res.json(body);
    expect(res.bodies[0]).toBe(body);
    expect(finish).not.toHaveBeenCalled();
    res.emit('close');
    res.emit('close');
    expect(finish.mock.calls).toEqual([[execution, 0]]);
  });

  it('does not check a request that a step refused before the model', () => {
    const res = new FakeResponse();
    const execution = executionOf(guard, restore);
    execution.walk.result.outcome = 'blocked';
    attachWorkflowToResponse(res.asExpress, execution, runtime, 'chat_completions');
    res.json({ ok: true });
    expect(res.bodies).toEqual([{ ok: true }]);
    expect(checkAnswer).not.toHaveBeenCalled();
  });

  describe.each(API_MODES)('with a Restore step only, in the %s format', (apiMode) => {
    it('restores a JSON answer at once, in a copy', () => {
      const res = new FakeResponse();
      const execution = executionOf(restore);
      attachWorkflowToResponse(res.asExpress, execution, runtime, apiMode);
      const body = jsonAnswer(apiMode, 'to [EMAIL_1]');
      res.json(body);
      expect(readAnswerText(res.bodies[0], apiMode)).toBe('to jane@acme.com');
      expect(readAnswerText(body, apiMode)).toBe('to [EMAIL_1]');
      res.emit('close');
      expect(finish).toHaveBeenCalledWith(execution, 1);
    });

    it('restores a stream as it goes, whatever the size of its chunks', () => {
      const res = eventStream();
      const execution = executionOf(restore);
      attachWorkflowToResponse(res.asExpress, execution, runtime, apiMode);
      const raw = Buffer.from(deltas(apiMode, 'é [EMA', 'IL_1] ', 'end'));
      for (const byte of raw.subarray(0, -1)) res.write(Buffer.from([byte]));
      expect(res.sent).not.toBe('');
      res.end(raw.subarray(-1));
      expect(readStreamAnswerText(res.sent, apiMode)).toBe('é jane@acme.com end');
      expect(res.ends).toBe(1);
      res.emit('close');
      expect(finish).toHaveBeenCalledWith(execution, 1);
    });
  });

  it('calls the callback of a write that sends nothing yet, and hands the next one on', async () => {
    const res = eventStream();
    const sent = jest.spyOn(res, 'write');
    attachWorkflowToResponse(res.asExpress, executionOf(restore), runtime, 'chat_completions');
    const write = res.asExpress.write.bind(res.asExpress) as (...args: unknown[]) => boolean;
    const raw = deltas('chat_completions', 'to [EMAIL_1]');
    const kept = jest.fn();
    const passed = jest.fn();
    expect(write(raw.slice(0, 10), kept)).toBe(true);
    expect(sent).not.toHaveBeenCalled();
    await settle();
    expect(kept).toHaveBeenCalledTimes(1);
    write(raw.slice(10), passed);
    expect(sent).toHaveBeenCalledWith(expect.stringContaining('jane@acme.com'), passed);
  });

  it('ends an empty stream, and leaves other bodies alone', () => {
    const empty = eventStream();
    attachWorkflowToResponse(empty.asExpress, executionOf(restore), runtime, 'messages');
    empty.end();
    expect(empty).toMatchObject({ sent: '', ends: 1 });

    const plain = new FakeResponse();
    attachWorkflowToResponse(plain.asExpress, executionOf(restore), runtime, 'messages');
    plain.json('[EMAIL_1]');
    plain.writableEnded = false;
    plain.write('[EMAIL_1]');
    expect(plain.sent).toBe('"[EMAIL_1]"[EMAIL_1]');

    const odd = eventStream();
    attachWorkflowToResponse(odd.asExpress, executionOf(restore), runtime, 'messages');
    odd.write(7);
    odd.end(8);
    expect(odd.sent).toBe('7');
  });

  describe('on a real response sent in one piece, whose length was announced', () => {
    const raw = deltas('chat_completions', 'to [EMAIL_1]');
    const serve = (execution: WorkflowExecution) => {
      const app = express();
      app.get('/', (_req, res) => {
        attachWorkflowToResponse(res, execution, runtime, 'chat_completions');
        res.setHeader('Content-Type', 'text/event-stream');
        res.send(raw);
      });
      return request(app).get('/').buffer(true);
    };

    it('sends the whole message of the guardrail', async () => {
      const message = 'This answer was withheld. '.repeat(20);
      checkAnswer.mockResolvedValue(message);
      const answer = await serve(executionOf(guard));
      expect(answer.headers['content-length']).toBeUndefined();
      expect(readStreamAnswerText(answer.text, 'chat_completions')).toBe(message);
      expect(answer.text).toContain('data: [DONE]');
    });

    it('sends the whole restored answer', async () => {
      const answer = await serve(executionOf(restore));
      expect(readStreamAnswerText(answer.text, 'chat_completions')).toBe('to jane@acme.com');
      expect(answer.text.endsWith('\n\n')).toBe(true);
    });
  });
});
