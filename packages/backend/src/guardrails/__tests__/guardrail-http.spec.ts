import { GuardrailCheckError } from '../guardrail-check.types';
import {
  cleanCategories,
  isRecord,
  postJson,
  withoutTrailingSlash,
} from '../clients/guardrail-http';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const reason = async (run: Promise<unknown>) =>
  run.then(
    () => 'no error',
    (error: unknown) => (error instanceof GuardrailCheckError ? error.reason : `other: ${error}`),
  );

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
