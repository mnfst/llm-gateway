import {
  NO_OUTPUT_ERROR_CODE,
  NO_OUTPUT_ERROR_MESSAGE,
  noOutputErrorMessage,
  qualifyChatCompletionBody,
  qualifyChatCompletionResponse,
} from '../empty-completion-qualifier';
import type { ProviderAttemptRef } from '../proxy-types';

const emptyMessage = { role: 'assistant', content: null };

function reply(
  message: unknown,
  extra: { finish_reason?: string | null; usage?: unknown } = {},
): Record<string, unknown> {
  const { finish_reason = null, usage } = extra;
  return {
    id: 'chatcmpl-1',
    choices: [{ index: 0, message, finish_reason }],
    ...(usage === undefined ? {} : { usage }),
  };
}

describe('qualifyChatCompletionBody', () => {
  it.each([[null], ['text'], [[1, 2]]])('passes a non-object body (%p)', (body) => {
    expect(qualifyChatCompletionBody(body)).toBeNull();
  });

  it('passes a body with neither choices nor error', () => {
    expect(qualifyChatCompletionBody({ id: 'x' })).toBeNull();
  });

  describe('error inside a 200 body', () => {
    it('takes the status from a numeric error code and keeps the provider message', () => {
      const error = { code: 429, message: 'Rate limit exceeded: free-models-per-min' };

      expect(qualifyChatCompletionBody({ error })).toEqual({ status: 429, body: { error } });
    });

    it('keeps the provider error fields', () => {
      const error = { code: 503, message: 'No instances available', metadata: { raw: 'x' } };

      expect(qualifyChatCompletionBody({ error, choices: null })).toEqual({
        status: 503,
        body: { error },
      });
    });

    it.each([
      ['a string code', 'rate_limit'],
      ['a 2xx code', 200],
      ['a code above 599', 600],
      ['a fractional code', 429.5],
      ['no code', undefined],
    ])('uses 502 for %s', (_label, code) => {
      const result = qualifyChatCompletionBody({ error: { code, message: 'Upstream failed' } });

      expect(result?.status).toBe(502);
      expect(result?.body.error.message).toBe('Upstream failed');
    });

    it.each([[undefined], ['']])(
      'fills in a message when the provider gave none (%p)',
      (message) => {
        const result = qualifyChatCompletionBody({ error: { code: 502, message } });

        expect(result).toEqual({
          status: 502,
          body: {
            error: {
              code: 502,
              message: 'Upstream provider returned an error inside an HTTP 200 response',
            },
          },
        });
      },
    );
  });

  it('fails an empty choices list as a malformed response', () => {
    expect(qualifyChatCompletionBody({ choices: [] })).toEqual({
      status: 502,
      body: {
        error: {
          message: 'Upstream provider returned a Chat Completions response without choices',
          type: 'server_error',
          code: 'malformed_response',
        },
      },
    });
  });

  describe('reply with no output', () => {
    const noOutput = {
      status: 502,
      body: {
        error: {
          message: NO_OUTPUT_ERROR_MESSAGE,
          type: 'server_error',
          code: NO_OUTPUT_ERROR_CODE,
        },
      },
    };

    it('fails when usage is missing and no choice has a finish reason', () => {
      expect(qualifyChatCompletionBody(reply(emptyMessage))).toEqual(noOutput);
    });

    it('fails when the provider reports zero prompt tokens, even with finish_reason stop', () => {
      const body = reply(
        { role: 'assistant', content: '' },
        { finish_reason: 'stop', usage: { prompt_tokens: 0, completion_tokens: 0 } },
      );

      expect(qualifyChatCompletionBody(body)).toEqual(noOutput);
    });

    it('fails a choice without a message when usage carries no prompt token count', () => {
      const body = { choices: [{ index: 0 }], usage: { total_tokens: 0 } };

      expect(qualifyChatCompletionBody(body)).toEqual(noOutput);
    });

    it('passes a deliberate empty reply that read the prompt (#3128)', () => {
      const body = reply(emptyMessage, {
        finish_reason: 'stop',
        usage: { prompt_tokens: 24, completion_tokens: 0 },
      });

      expect(qualifyChatCompletionBody(body)).toBeNull();
    });

    it('passes a deliberate empty reply that finished without reporting usage (#3128)', () => {
      expect(qualifyChatCompletionBody(reply(emptyMessage, { finish_reason: 'stop' }))).toBeNull();
    });

    it('passes when one choice of several finished', () => {
      const body = {
        choices: [
          { index: 0, message: emptyMessage, finish_reason: null },
          { index: 1, message: emptyMessage, finish_reason: 'content_filter' },
        ],
      };

      expect(qualifyChatCompletionBody(body)).toBeNull();
    });

    it('passes a content filter verdict even with zero prompt tokens', () => {
      const body = reply(emptyMessage, {
        finish_reason: 'content_filter',
        usage: { prompt_tokens: 0, completion_tokens: 0 },
      });

      expect(qualifyChatCompletionBody(body)).toBeNull();
    });

    it('passes a non-object choice', () => {
      expect(qualifyChatCompletionBody({ choices: ['?'] })).toBeNull();
    });

    it.each([
      ['text', { role: 'assistant', content: 'Hi' }],
      ['content parts', { role: 'assistant', content: [{ type: 'text', text: 'Hi' }] }],
      [
        'a tool call only',
        {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{}' } }],
        },
      ],
      ['reasoning only', { role: 'assistant', content: '', reasoning: 'Thinking it over' }],
      ['reasoning_content only', { role: 'assistant', content: null, reasoning_content: 'Done' }],
      ['audio', { role: 'assistant', content: null, audio: { id: 'a1' } }],
    ])('passes a reply with %s and zero prompt tokens', (_label, message) => {
      const body = reply(message, { usage: { prompt_tokens: 0 } });

      expect(qualifyChatCompletionBody(body)).toBeNull();
    });

    it('does not count empty tool_calls or a null refusal as output', () => {
      const body = reply({ role: 'assistant', content: '', tool_calls: [], refusal: null });

      expect(qualifyChatCompletionBody(body)).toEqual(noOutput);
    });
  });
});

describe('qualifyChatCompletionResponse', () => {
  function attempt(): ProviderAttemptRef & { finishRecording: jest.Mock } {
    return {
      id: 'attempt-1',
      attemptNumber: 1,
      startedAtMs: 0,
      startedAt: new Date(0).toISOString(),
      pendingWrite: Promise.resolve(true),
      finishRecording: jest.fn().mockResolvedValue(undefined),
    };
  }

  function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }

  it('leaves a non-200 response alone', async () => {
    const response = json({ error: { code: 429 } }, 429);

    await expect(qualifyChatCompletionResponse(response)).resolves.toBe(response);
  });

  it('leaves a body that is not JSON alone', async () => {
    const response = new Response('not-json', { status: 200 });

    await expect(qualifyChatCompletionResponse(response)).resolves.toBe(response);
  });

  it('leaves a reply with output alone and records nothing', async () => {
    const response = json(reply({ role: 'assistant', content: 'Hi' }));
    const ref = attempt();

    await expect(qualifyChatCompletionResponse(response, ref)).resolves.toBe(response);
    expect(ref.finishRecording).not.toHaveBeenCalled();
  });

  it('records the upstream body and returns the failure', async () => {
    const upstream = reply(emptyMessage, { usage: { prompt_tokens: 0, completion_tokens: 0 } });
    const ref = attempt();

    const result = await qualifyChatCompletionResponse(json(upstream), ref);

    expect(ref.finishRecording).toHaveBeenCalledWith({ type: 'json', body: upstream });
    expect(result.status).toBe(502);
    expect(result.headers.get('content-type')).toBe('application/json');
    await expect(result.json()).resolves.toMatchObject({ error: { code: NO_OUTPUT_ERROR_CODE } });
  });

  it('returns an in-body error with its status without an attempt to record on', async () => {
    const result = await qualifyChatCompletionResponse(
      json({ error: { code: 429, message: 'Rate limited' } }),
    );

    expect(result.status).toBe(429);
    await expect(result.json()).resolves.toEqual({ error: { code: 429, message: 'Rate limited' } });
  });
});

describe('noOutputErrorMessage', () => {
  it('returns the Manifest message for a no-output error body', () => {
    const raw = JSON.stringify({ error: { code: NO_OUTPUT_ERROR_CODE, message: 'anything' } });

    expect(noOutputErrorMessage(raw)).toBe(NO_OUTPUT_ERROR_MESSAGE);
  });

  it.each([
    ['another code', JSON.stringify({ error: { code: 'malformed_response' } })],
    ['no error object', JSON.stringify({ error: 'boom' })],
    ['a non-object body', 'null'],
    ['invalid JSON', 'not-json'],
  ])('returns null for %s', (_label, raw) => {
    expect(noOutputErrorMessage(raw)).toBeNull();
  });
});
