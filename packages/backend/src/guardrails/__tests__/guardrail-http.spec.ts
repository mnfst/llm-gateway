import { GuardrailCheckError } from '../guardrail-check.types';
import {
  cleanCategories,
  isRecord,
  MAX_ANSWER_BYTES,
  postJson,
  readJson,
  withoutTrailingSlash,
} from '../clients/guardrail-http';
import { reasonOf } from './guardrail-test-helpers';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const reason = reasonOf;

describe('postJson', () => {
  const signal = () => new AbortController().signal;

  it('posts JSON with the key as a bearer token and refuses redirects', async () => {
    const fetchFn = jest.fn().mockResolvedValue(json({ fine: true }));
    const live = signal();
    const answer = await postJson({
      fetchFn,
      url: 'https://guard.test/v1',
      apiKey: 'sk-1',
      body: { a: 1 },
      signal: live,
    });
    expect(answer).toEqual({ fine: true });
    expect(fetchFn).toHaveBeenCalledWith('https://guard.test/v1', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: 'Bearer sk-1',
      },
      body: '{"a":1}',
      redirect: 'error',
      signal: live,
    });
  });

  it('sends no Authorization header without a key', async () => {
    const fetchFn = jest.fn().mockResolvedValue(json([]));
    await postJson({
      fetchFn,
      url: 'https://guard.test',
      apiKey: null,
      body: {},
      signal: signal(),
    });
    expect(fetchFn.mock.calls[0][1].headers).not.toHaveProperty('Authorization');
  });

  it('adds the headers of a provider that reads its key elsewhere', async () => {
    const fetchFn = jest.fn().mockResolvedValue(json({}));
    await postJson({
      fetchFn,
      url: 'https://guard.test',
      headers: { 'Ocp-Apim-Subscription-Key': 'az-1' },
      body: {},
      signal: signal(),
    });
    expect(fetchFn.mock.calls[0][1].headers).toEqual({
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Ocp-Apim-Subscription-Key': 'az-1',
    });
  });

  it('reports the status of a refused call, and nothing of its body', async () => {
    const fetchFn = jest.fn().mockResolvedValue(json({ error: 'the key sk-1 is wrong' }, 401));
    const error = await postJson({
      fetchFn,
      url: 'https://guard.test',
      body: {},
      signal: signal(),
    }).catch((caught: unknown) => caught as GuardrailCheckError);
    expect(error).toBeInstanceOf(GuardrailCheckError);
    expect((error as GuardrailCheckError).reason).toBe('http_401');
    expect((error as GuardrailCheckError).message).toBe('Guardrail check failed: http_401');
    expect((error as GuardrailCheckError).name).toBe('GuardrailCheckError');
  });

  it('reports a refused call whose answer has no body', async () => {
    const fetchFn = jest.fn().mockResolvedValue({ ok: false, status: 503, body: null });
    expect(
      await reason(postJson({ fetchFn, url: 'https://guard.test', body: {}, signal: signal() })),
    ).toBe('http_503');
  });

  it('reports the status even when the body of the answer cannot be dropped', async () => {
    const cancel = jest.fn().mockRejectedValue(new Error('already closed'));
    const fetchFn = jest.fn().mockResolvedValue({ ok: false, status: 502, body: { cancel } });
    expect(
      await reason(postJson({ fetchFn, url: 'https://guard.test', body: {}, signal: signal() })),
    ).toBe('http_502');
    expect(cancel).toHaveBeenCalled();
  });

  it('tells a network failure from an abort', async () => {
    const failing = jest.fn().mockRejectedValue(new TypeError('fetch failed'));
    expect(
      await reason(
        postJson({ fetchFn: failing, url: 'https://guard.test', body: {}, signal: signal() }),
      ),
    ).toBe('network');
    expect(
      await reason(
        postJson({
          fetchFn: failing,
          url: 'https://guard.test',
          body: {},
          signal: AbortSignal.abort(),
        }),
      ),
    ).toBe('timeout');
  });

  it('reports an answer that is not JSON as unreadable, or as a timeout when it was cut', async () => {
    const html = () => jest.fn().mockResolvedValue(new Response('<html>', { status: 200 }));
    expect(
      await reason(
        postJson({ fetchFn: html(), url: 'https://guard.test', body: {}, signal: signal() }),
      ),
    ).toBe('unreadable');
    const controller = new AbortController();
    const cut = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        controller.abort();
        throw new Error('aborted');
      },
    });
    expect(
      await reason(
        postJson({ fetchFn: cut, url: 'https://guard.test', body: {}, signal: controller.signal }),
      ),
    ).toBe('timeout');
  });
});

describe('readJson', () => {
  const encoder = new TextEncoder();
  /** An answer whose body comes in the given chunks, then goes on for ever when `endless`. */
  function streamed(chunks: string[], endless = false) {
    const cancel = jest.fn();
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent < chunks.length) controller.enqueue(encoder.encode(chunks[sent++]));
        else if (endless) controller.enqueue(encoder.encode('x'.repeat(65_536)));
        else controller.close();
      },
      cancel,
    });
    return { response: new Response(body), cancel };
  }

  it('reads an answer that comes in several parts', async () => {
    const { response } = streamed(['{"flagged": tr', 'ue, "name": "caf', 'é"}']);
    expect(await readJson(response)).toEqual({ flagged: true, name: 'café' });
  });

  it('reads an answer of exactly the largest size, and refuses one byte more', async () => {
    const answer = (bytes: number) => `"${'x'.repeat(bytes - 2)}"`;
    const largest = await readJson(new Response(answer(MAX_ANSWER_BYTES)));
    expect(largest).toHaveLength(MAX_ANSWER_BYTES - 2);
    await expect(readJson(new Response(answer(MAX_ANSWER_BYTES + 1)))).rejects.toThrow(
      'answer_too_large',
    );
  });

  it('stops reading an answer that never ends, and reports it as unreadable', async () => {
    const { response, cancel } = streamed(['{"flagged": "'], true);
    const fetchFn = jest.fn().mockResolvedValue(response);
    const signal = new AbortController().signal;
    expect(await reason(postJson({ fetchFn, url: 'https://guard.test', body: {}, signal }))).toBe(
      'unreadable',
    );
    expect(cancel).toHaveBeenCalled();
  });

  it('refuses a long answer even when its stream cannot be dropped', async () => {
    const read = jest
      .fn()
      .mockResolvedValue({ done: false, value: new Uint8Array(MAX_ANSWER_BYTES + 1) });
    const cancel = jest.fn().mockRejectedValue(new Error('already closed'));
    const response = { body: { getReader: () => ({ read, cancel }) } } as unknown as Response;
    await expect(readJson(response)).rejects.toThrow('answer_too_large');
    expect(read).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalled();
  });

  it('reads an answer that has no stream to count', async () => {
    const response = { body: null, json: async () => ({ fine: true }) } as unknown as Response;
    expect(await readJson(response)).toEqual({ fine: true });
  });
});

describe('helpers', () => {
  it('keeps distinct, trimmed labels of a bounded size and number', () => {
    expect(cleanCategories([' Hate ', 'Hate', '', 3, null, 'Privacy'])).toEqual([
      'Hate',
      'Privacy',
    ]);
    expect(cleanCategories(['x'.repeat(500)])[0]).toHaveLength(120);
    const many = Array.from({ length: 80 }, (_, index) => `c${index}`);
    expect(cleanCategories(many)).toHaveLength(50);
  });

  it('removes the slashes that end a URL', () => {
    expect(withoutTrailingSlash(' https://guard.test/v1// ')).toBe('https://guard.test/v1');
  });

  it('tells an object from the rest', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord('a')).toBe(false);
  });
});
