import {
  DEFAULT_STREAM_WARMUP_MS,
  parseStreamWarmupMs,
  peekStream,
  warmupFailureResponse,
} from '../stream-warmup';

function makeStream(chunks: Uint8Array[], delayMs = 0): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      if (i < chunks.length) {
        controller.enqueue(chunks[i++]);
      } else {
        controller.close();
      }
    },
  });
}

function emptyStream(): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.close();
    },
  });
}

function hangingStream(): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    pull() {
      // Return a promise that resolves when the stream is cancelled,
      // preventing the process from hanging after the test.
      return new Promise<void>((resolve) => {
        const check = setInterval(() => {
          // Pull is no longer called once the reader is cancelled/released
          clearInterval(check);
          resolve();
        }, 50);
      });
    },
  });
}

function errorStream(message: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.error(new Error(message));
    },
  });
}

async function collectStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let result = '';
  let done = false;
  while (!done) {
    const read = await reader.read();
    done = read.done;
    if (read.value) result += decoder.decode(read.value, { stream: !done });
  }
  return result;
}

describe('peekStream', () => {
  describe('timeout config', () => {
    it('defaults to 15000 ms when env var is unset', () => {
      expect(parseStreamWarmupMs(undefined)).toBe(DEFAULT_STREAM_WARMUP_MS);
    });

    it('uses the configured value when env var is a positive integer', () => {
      expect(parseStreamWarmupMs('45000')).toBe(45_000);
    });

    it('falls back to 15000 ms when env var is non-numeric', () => {
      expect(parseStreamWarmupMs('abc')).toBe(DEFAULT_STREAM_WARMUP_MS);
    });

    it.each(['45000abc', '45000.5', '45_000', ' 45000'])(
      'falls back to 15000 ms when env var is not digits-only: %s',
      (rawValue) => {
        expect(parseStreamWarmupMs(rawValue)).toBe(DEFAULT_STREAM_WARMUP_MS);
      },
    );

    it('falls back to 15000 ms when env var is negative', () => {
      expect(parseStreamWarmupMs('-1')).toBe(DEFAULT_STREAM_WARMUP_MS);
    });

    it('falls back to 15000 ms when env var is zero', () => {
      expect(parseStreamWarmupMs('0')).toBe(DEFAULT_STREAM_WARMUP_MS);
    });
  });

  it('returns success and preserves data for a healthy stream', async () => {
    const data = new TextEncoder().encode('data: {"content":"hello"}\n\n');
    const stream = makeStream([data, new TextEncoder().encode('data: [DONE]\n\n')]);

    const result = await peekStream(stream, 5000);

    expect(result.ok).toBe(true);
    if (result.ok) {
      const text = await collectStream(result.stream);
      expect(text).toContain('hello');
      expect(text).toContain('[DONE]');
    }
  });

  it('returns failure for an empty stream', async () => {
    const result = await peekStream(emptyStream(), 5000);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('empty');
    }
  });

  it('returns failure when stream times out', async () => {
    const result = await peekStream(hangingStream(), 100);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('timeout');
    }
  });

  it('returns failure when stream errors immediately', async () => {
    const result = await peekStream(errorStream('provider died'), 5000);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('error');
      expect(result.message).toContain('provider died');
    }
  });

  describe('caller signal', () => {
    it('throws the abort when the caller left, instead of reporting a failure', async () => {
      const caller = new AbortController();
      const source = new ReadableStream<Uint8Array>({
        start(controller) {
          caller.signal.addEventListener('abort', () => controller.error(caller.signal.reason));
        },
      });

      const peeked = peekStream(source, 5000, caller.signal);
      caller.abort();

      await expect(peeked).rejects.toBe(caller.signal.reason);
    });

    it('still reports a provider error while the caller is there', async () => {
      const { signal } = new AbortController();

      await expect(peekStream(errorStream('provider died'), 5000, signal)).resolves.toMatchObject({
        ok: false,
        reason: 'error',
        message: 'provider died',
      });
    });
  });

  it('replays buffered chunk before remaining data', async () => {
    const chunk1 = new TextEncoder().encode('chunk1');
    const chunk2 = new TextEncoder().encode('chunk2');
    const chunk3 = new TextEncoder().encode('chunk3');
    const stream = makeStream([chunk1, chunk2, chunk3]);

    const result = await peekStream(stream, 5000);

    expect(result.ok).toBe(true);
    if (result.ok) {
      const text = await collectStream(result.stream);
      expect(text).toBe('chunk1chunk2chunk3');
    }
  });

  it('works with a single-chunk stream', async () => {
    const data = new TextEncoder().encode('only-chunk');
    const stream = makeStream([data]);

    const result = await peekStream(stream, 5000);

    expect(result.ok).toBe(true);
    if (result.ok) {
      const text = await collectStream(result.stream);
      expect(text).toBe('only-chunk');
    }
  });

  it('cancels the source reader when the returned stream is cancelled', async () => {
    const data = new TextEncoder().encode('chunk');
    const source = makeStream([data]);

    const result = await peekStream(source, 5000);

    expect(result.ok).toBe(true);
    if (result.ok) {
      await expect(result.stream.cancel()).resolves.toBeUndefined();
    }
  });

  it('propagates mid-stream errors after warmup succeeds', async () => {
    let pullCount = 0;
    const source = new ReadableStream<Uint8Array>({
      pull(controller) {
        pullCount++;
        if (pullCount === 1) {
          controller.enqueue(new TextEncoder().encode('first'));
        } else {
          controller.error(new Error('upstream died mid-stream'));
        }
      },
    });

    const result = await peekStream(source, 5000);
    expect(result.ok).toBe(true);

    if (result.ok) {
      const reader = result.stream.getReader();
      const first = await reader.read();
      expect(new TextDecoder().decode(first.value)).toBe('first');

      await expect(reader.read()).rejects.toThrow('upstream died mid-stream');
    }
  });

  it('peeks an already-peeked stream without waiting for new data', async () => {
    // The healed Autofix retry is warmed up once, then proxyRequest warms up
    // the returned stream again: the buffered first chunk must satisfy it.
    const enc = new TextEncoder();
    const first = await peekStream(makeStream([enc.encode('a'), enc.encode('b')], 500), 1_000);
    if (!first.ok) throw new Error('first peek failed');

    const second = await peekStream(first.stream, 10);

    expect(second.ok).toBe(true);
    if (second.ok) expect(await collectStream(second.stream)).toBe('ab');
  });

  describe('first event', () => {
    const enc = new TextEncoder();
    const chunks = (...texts: string[]) => makeStream(texts.map((text) => enc.encode(text)));

    it.each([
      [
        'an OpenRouter error after keep-alive comments',
        [
          ': OPENROUTER PROCESSING\n\n',
          'data: {"error":{"code":429,"message":"Rate limited"}}\n\n',
        ],
        429,
        { code: 429, message: 'Rate limited' },
      ],
      [
        'an Anthropic error event split across chunks',
        [
          'event: error\n',
          'data: {"type":"error","error":{"type":"overloaded_error",',
          '"message":"Overloaded"}}\n\n',
        ],
        529,
        { type: 'overloaded_error', message: 'Overloaded' },
      ],
      [
        'a flat Responses error event',
        ['data: {"type":"error","code":"server_error","message":"Boom"}\n\n'],
        502,
        { code: 'server_error', message: 'Boom' },
      ],
      [
        'a failed Responses run',
        [
          'data: {"type":"response.failed","response":{"error":{"code":"server_error","message":"Boom"}}}\n\n',
        ],
        502,
        { code: 'server_error', message: 'Boom' },
      ],
      [
        'a failed Responses run with no details',
        ['data: {"type":"response.failed"}\n\n'],
        502,
        { message: 'Upstream provider returned an error inside an HTTP 200 response' },
      ],
      [
        'a numeric status next to a string code',
        ['data: {"error":{"code":"quota","status":402,"message":"Pay"}}\n\n'],
        402,
        { code: 'quota', status: 402, message: 'Pay' },
      ],
      [
        'a Responses rate limit named by its code',
        ['data: {"type":"error","code":"rate_limit_exceeded","message":"Slow down"}\n\n'],
        429,
        { code: 'rate_limit_exceeded', message: 'Slow down' },
      ],
      [
        'an error after a long run of comments',
        [': ping\n\n'.repeat(10_000), 'data: {"error":{"code":429,"message":"Busy"}}\n\n'],
        429,
        { code: 429, message: 'Busy' },
      ],
      ['a string error', ['data: {"error":"no capacity"}\n\n'], 502, { message: 'no capacity' }],
      ['a plain-text error event', ['event: error\ndata: died\n\n'], 502, { message: 'died' }],
      [
        'an error the stream ends on without a blank line',
        ['data: {"error":{"code":503,"message":"Unavailable"}}'],
        503,
        { code: 503, message: 'Unavailable' },
      ],
    ])('fails on %s', async (_name, texts, status, error) => {
      const result = await peekStream(chunks(...texts), 5000);

      if (result.ok) throw new Error('expected a failure');
      expect(result.reason).toBe('provider_error');
      expect(result.message).toBe(error.message);
      const response = warmupFailureResponse(result);
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error });
    });

    it.each([
      [
        'comments before the first token',
        [': ping\n\n', 'data: {"choices":[]}\n\n', 'data: x\n\n'],
      ],
      ['a null error field', ['data: {"error":null,"choices":[{"delta":{"content":"a"}}]}\n\n']],
      ['a JSON value that is not an object', ['data: 1\n\n']],
      ['text that only starts like an SSE field', ['data from provider']],
      ['text after a line that looks like SSE', [': note\nplain text\n']],
      ['a body that is not an event stream', ['{"error":{"message":"not SSE"}}']],
      [
        'an error after the first token',
        [
          'data: {"choices":[{"delta":{"content":"a"}}]}\n\n',
          'data: {"error":{"message":"late"}}\n\n',
        ],
      ],
      ['a first event too large to hold back', [`data: ${'x'.repeat(70_000)}`, '\n\n']],
    ])('passes %s through untouched', async (_name, texts) => {
      const result = await peekStream(chunks(...texts), 5000);

      if (!result.ok) throw new Error('expected success');
      expect(await collectStream(result.stream)).toBe(texts.join(''));
    });

    describe('Chat Completions reply without output', () => {
      const DONE = 'data: [DONE]\n\n';
      const event = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
      const delta = (value: unknown, finish_reason: string | null = null) =>
        event({ choices: [{ index: 0, delta: value, finish_reason }] });
      const usage = (prompt_tokens: number) =>
        event({ choices: [], usage: { prompt_tokens, completion_tokens: 0 } });
      const ROLE = delta({ role: 'assistant', content: '', reasoning: null, tool_calls: [] });

      it.each([
        ['ends with zero prompt tokens', [ROLE, delta({}, 'stop'), usage(0), DONE]],
        ['ends with zero prompt tokens and no [DONE]', [ROLE, delta({}, 'stop'), usage(0)]],
        ['ends with no finish reason and no usage', [ROLE, DONE]],
        ['stops after a role', [': ping\n\n', ROLE]],
        ['only reports empty usage', [usage(0), DONE]],
      ])('fails when it %s', async (_name, texts) => {
        const result = await peekStream(chunks(...texts), 5000);

        if (result.ok) throw new Error('expected a failure');
        const response = warmupFailureResponse(result);
        expect(response.status).toBe(502);
        expect(await response.json()).toMatchObject({ error: { code: 'no_output' } });
      });

      it('fails on the error sent after empty chunks', async () => {
        const texts = [ROLE, event({ error: { code: 429, message: 'Busy' } })];
        const result = await peekStream(chunks(...texts), 5000);

        if (result.ok) throw new Error('expected a failure');
        expect(warmupFailureResponse(result).status).toBe(429);
      });

      it.each([
        ['has read the prompt', [ROLE, delta({}, 'stop'), usage(12), DONE]],
        ['finished and reports no usage', [ROLE, delta({}, 'stop'), DONE]],
        ['was blocked by a content filter', [ROLE, delta({}, 'content_filter'), usage(0), DONE]],
        ['has text', [ROLE, delta({ content: 'hi' }), usage(0), DONE]],
        ['has reasoning', [ROLE, delta({ reasoning: 'hm' }), usage(0), DONE]],
        ['has a tool call', [ROLE, delta({ tool_calls: [{ index: 0 }] }), usage(0), DONE]],
        ['has a whole message', [event({ choices: [{ message: { content: 'hi' } }] }), usage(0)]],
        ['has a choice we do not know', [event({ choices: ['hi'] }), usage(0)]],
        ['goes on with another kind of event', [ROLE, 'data: 1\n\n']],
        ['is only a [DONE]', [DONE]],
      ])('passes a reply that %s', async (_name, texts) => {
        const result = await peekStream(chunks(...texts), 5000);

        if (!result.ok) throw new Error('expected success');
        expect(await collectStream(result.stream)).toBe(texts.join(''));
      });

      describe('on a stream that stays open', () => {
        const open = () => {
          let controller!: ReadableStreamDefaultController<Uint8Array>;
          const cancelled = jest.fn();
          const source = new ReadableStream<Uint8Array>({
            start: (c) => void (controller = c),
            cancel: cancelled,
          });
          return {
            source,
            cancelled,
            send: (text: string) => controller.enqueue(enc.encode(text)),
          };
        };
        const isHeld = async (peek: Promise<unknown>) => {
          const wait = new Promise((resolve) => setTimeout(resolve, 30, 'held'));
          return (await Promise.race([peek, wait])) === 'held';
        };

        it('holds the reply until its first output, then lets it through', async () => {
          const { source, cancelled, send } = open();
          send(ROLE);
          const peek = peekStream(source, 5000);
          expect(await isHeld(peek)).toBe(true);

          send(delta({ content: 'hi' }));
          const result = await peek;

          if (!result.ok) throw new Error('expected success');
          await result.stream.cancel();
          expect(cancelled).toHaveBeenCalledTimes(1);
        });

        it('holds a silent model for the whole window, then passes it on', async () => {
          const { source, cancelled, send } = open();
          send(ROLE);
          const started = Date.now();
          const peek = peekStream(source, 300);
          expect(await isHeld(peek)).toBe(true);

          const result = await peek;

          // Timers may fire a few ms early.
          expect(Date.now() - started).toBeGreaterThanOrEqual(290);
          if (!result.ok) throw new Error('expected success');
          await result.stream.cancel();
          expect(cancelled).toHaveBeenCalledTimes(1);
        });
      });
    });

    it('fails when the stream ends after comments only', async () => {
      const result = await peekStream(chunks(': ping\n\n'), 5000);

      expect(result).toMatchObject({ ok: false, reason: 'empty' });
    });

    it('passes a slow stream on once the window closes, without losing a chunk', async () => {
      let pulls = 0;
      const source = new ReadableStream<Uint8Array>({
        async pull(controller) {
          pulls++;
          if (pulls === 1) return controller.enqueue(enc.encode(': ping\n\n'));
          if (pulls === 3) return controller.close();
          await new Promise((resolve) => setTimeout(resolve, 100));
          controller.enqueue(enc.encode('data: hello\n\n'));
        },
      });

      const result = await peekStream(source, 30);

      if (!result.ok) throw new Error('expected success');
      expect(await collectStream(result.stream)).toBe(': ping\n\ndata: hello\n\n');
    });

    it('answers 502 for a failure that is not a provider error', async () => {
      const response = warmupFailureResponse({ ok: false, reason: 'timeout', message: 'slow' });

      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ error: { message: 'Stream warmup failed: slow' } });
    });
  });
});
