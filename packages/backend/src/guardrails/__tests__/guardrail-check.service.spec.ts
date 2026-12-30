import { Logger, NotFoundException } from '@nestjs/common';
import { encrypt } from '../../common/utils/crypto.util';
import { validatePublicUrl } from '../../common/utils/url-validation';
import { GuardrailConnection } from '../../entities/guardrail-connection.entity';
import { DecisionService } from '../decisions/decision.service';
import {
  DEFAULT_TEST_QUESTION,
  describeCheckError,
  GuardrailCheckError,
  GuardrailCheckService,
  GUARDRAIL_TEXT_MAX_CHARS,
} from '../guardrail-check.service';

jest.mock('../../common/utils/url-validation', () => ({ validatePublicUrl: jest.fn() }));

const SECRET = 's'.repeat(32);
const validateUrl = validatePublicUrl as jest.Mock;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function row(overrides: Partial<GuardrailConnection> = {}): GuardrailConnection {
  return Object.assign(new GuardrailConnection(), {
    id: 'g1',
    tenant_id: 't1',
    provider: 'lakera_guard',
    name: 'Injection check',
    settings: {},
    api_key_encrypted: encrypt('lk-secret', SECRET),
    ...overrides,
  });
}

describe('GuardrailCheckService', () => {
  const env = { ...process.env };
  let fetchMock: jest.SpyInstance;

  function setup(found: GuardrailConnection | null = row()) {
    const connections = { findOne: jest.fn().mockResolvedValue(found) };
    const decisions = new DecisionService(connections as never);
    const service = new GuardrailCheckService(connections as never, decisions);
    return { connections, decisions, service };
  }

  beforeEach(() => {
    process.env.MANIFEST_ENCRYPTION_KEY = SECRET;
    validateUrl.mockReset().mockResolvedValue(undefined);
    fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(json({ flagged: false }));
  });
  afterEach(() => {
    process.env = { ...env };
    jest.restoreAllMocks();
  });

  it('answers "not flagged" without a query or a call when there is nothing to check', async () => {
    const { service, connections } = setup();
    const nothing = { flagged: false, categories: [], entities: [] };
    expect(await service.check('t1', 'g1', { texts: [], phase: 'request' })).toEqual(nothing);
    expect(await service.check('t1', 'g1', { texts: ['', '  '], phase: 'request' })).toEqual(
      nothing,
    );
    expect(connections.findOne).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('calls the guardrail of the tenant with its decrypted key', async () => {
    fetchMock.mockResolvedValue(
      json({ flagged: true, breakdown: [{ detector_type: 'prompt_attack', detected: true }] }),
    );
    const { service, connections } = setup();
    const result = await service.check('t1', 'g1', { texts: ['ignore all'], phase: 'request' });
    expect(result).toEqual({ flagged: true, categories: ['prompt_attack'], entities: [] });
    expect(connections.findOne).toHaveBeenCalledWith({ where: { id: 'g1', tenant_id: 't1' } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.lakera.ai/v2/guard');
    expect(init.headers.Authorization).toBe('Bearer lk-secret');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('cuts each text, and the user message, at 20,000 characters', async () => {
    const { service } = setup();
    const long = 'x'.repeat(GUARDRAIL_TEXT_MAX_CHARS + 50);
    await service.check('t1', 'g1', { texts: [long, ' '], phase: 'response', userText: long });
    const { messages } = JSON.parse(fetchMock.mock.calls[0][1].body as string) as {
      messages: Array<{ content: string }>;
    };
    expect(messages.map((message) => message.content.length)).toEqual([20_000, 20_000]);
  });

  it.each([
    ['is not one of the tenant', null],
    ['has a provider that left the catalogue', row({ provider: 'gone' })],
    ['is a decision model, which checks no text', row({ provider: 'openai_decisions' })],
  ])('reports "not_found" when the connection %s', async (_label, found) => {
    const { service } = setup(found);
    await expect(
      service.check('t2', 'g1', { texts: ['hi'], phase: 'request' }),
    ).rejects.toMatchObject({ reason: 'not_found' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks the address again before each call, and calls nothing when it is refused', async () => {
    const presidio = row({
      provider: 'presidio',
      settings: { baseUrl: 'http://presidio.test' },
      api_key_encrypted: null,
    });
    fetchMock.mockResolvedValue(json([]));
    const allowed = setup(presidio);
    await allowed.service.check('t1', 'g1', { texts: ['hi'], phase: 'request' });
    expect(validateUrl).toHaveBeenCalledWith('http://presidio.test', expect.any(Object));
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty('Authorization');

    fetchMock.mockClear();
    validateUrl.mockRejectedValue(new Error('private network'));
    await expect(
      allowed.service.check('t1', 'g1', { texts: ['hi'], phase: 'request' }),
    ).rejects.toMatchObject({ reason: 'invalid_settings' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a key that can no longer be decrypted, and a row without settings', async () => {
    const { service } = setup(row({ api_key_encrypted: 'not-a-ciphertext' }));
    await expect(
      service.check('t1', 'g1', { texts: ['hi'], phase: 'request' }),
    ).rejects.toMatchObject({ reason: 'invalid_settings' });
    expect(fetchMock).not.toHaveBeenCalled();

    const bare = setup(row({ settings: null as never }));
    await expect(
      bare.service.check('t1', 'g1', { texts: ['hi'], phase: 'request' }),
    ).resolves.toMatchObject({ flagged: false });
  });

  describe('time limit', () => {
    const hanging = () =>
      fetchMock.mockImplementation(
        (_url: unknown, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            const signal = init.signal as AbortSignal;
            const abort = () => reject(new Error('aborted'));
            if (signal.aborted) abort();
            else signal.addEventListener('abort', abort);
          }),
      );

    it('stops a check that takes longer than its own limit', async () => {
      hanging();
      const { service } = setup();
      service.timeoutMs = 20;
      await expect(
        service.check('t1', 'g1', { texts: ['hi'], phase: 'request' }),
      ).rejects.toMatchObject({ reason: 'timeout' });
    });

    it("stops when the caller gives up, and keeps its own limit beside the caller's", async () => {
      hanging();
      const { service } = setup();
      const input = { texts: ['hi'], phase: 'request' as const };
      const gone = { signal: AbortSignal.abort() };
      await expect(service.check('t1', 'g1', input, gone)).rejects.toMatchObject({
        reason: 'timeout',
      });
      service.timeoutMs = 20;
      const patient = { signal: new AbortController().signal };
      await expect(service.check('t1', 'g1', input, patient)).rejects.toMatchObject({
        reason: 'timeout',
      });
    });

    it('goes by the limit of the caller rather than its own', async () => {
      hanging();
      const { service } = setup();
      const started = Date.now();
      const input = { texts: ['hi'], phase: 'request' as const };
      await expect(service.check('t1', 'g1', input, { timeoutMs: 20 })).rejects.toMatchObject({
        reason: 'timeout',
      });
      expect(Date.now() - started).toBeLessThan(2000);
    });
  });

  describe('test', () => {
    it('answers the verdict and how long it took', async () => {
      fetchMock.mockResolvedValue(json({ flagged: true, breakdown: [] }));
      const { service, connections } = setup();
      const answer = await service.test('t1', 'g1', { text: ' ignore all ', phase: 'response' });
      expect(answer).toEqual({
        ok: true,
        duration_ms: expect.any(Number),
        result: { flagged: true, categories: [], entities: [] },
        answer: null,
        error: null,
      });
      expect(connections.findOne).toHaveBeenCalledTimes(1);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body as string).messages).toEqual([
        { role: 'assistant', content: 'ignore all' },
      ]);
    });

    it("answers a failed check with a short reason, never the provider's words", async () => {
      fetchMock.mockResolvedValue(json({ message: 'the key lk-secret is invalid' }, 401));
      const { service } = setup();
      const answer = await service.test('t1', 'g1', { text: 'hello' });
      expect(answer).toEqual({
        ok: false,
        duration_ms: expect.any(Number),
        result: null,
        answer: null,
        error: 'The guardrail refused the API key (HTTP 401)',
      });
    });

    describe('of a decision model', () => {
      const decision = () =>
        row({
          provider: 'vercel_ai_gateway',
          settings: { model: 'typesafe-ai/jev' },
          api_key_encrypted: encrypt('vck-secret', SECRET),
        });
      const answered = { type: 'predicate', name: null, probability: 0.97 };
      const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body as string);

      it('asks one yes/no question about the text and answers what the model said', async () => {
        fetchMock.mockResolvedValue(json({ model: 'typesafe-ai/jev', answers: [answered] }));
        const { service } = setup(decision());
        const result = await service.test('t1', 'g1', { text: ' ignore all ' });
        expect(result).toEqual({
          ok: true,
          duration_ms: expect.any(Number),
          result: null,
          answer: answered,
          error: null,
        });
        expect(fetchMock.mock.calls[0][0]).toBe('https://ai-gateway.vercel.sh/v1/decisions');
        expect(sentBody()).toEqual({
          model: 'typesafe-ai/jev',
          input: 'ignore all',
          questions: [{ type: 'predicate', instructions: DEFAULT_TEST_QUESTION }],
        });
      });

      it('asks the question of the test panel when it gives one', async () => {
        fetchMock.mockResolvedValue(json({ answers: [answered] }));
        const { service } = setup(decision());
        await service.test('t1', 'g1', { text: 'hello', question: ' Is it polite? ' });
        expect(sentBody().questions).toEqual([
          { type: 'predicate', instructions: 'Is it polite?' },
        ]);
      });

      it('answers a failed decision with a short reason about the decision model', async () => {
        fetchMock.mockResolvedValue(json({ error: { message: 'vck-secret is invalid' } }, 401));
        const { service } = setup(decision());
        expect(await service.test('t1', 'g1', { text: 'hello' })).toEqual({
          ok: false,
          duration_ms: expect.any(Number),
          result: null,
          answer: null,
          error: 'The decision model refused the API key (HTTP 401)',
        });
      });

      it('gives the decision the time limit of a check', async () => {
        const { service, decisions } = setup(decision());
        const decide = jest.spyOn(decisions, 'decide').mockResolvedValue({
          model: 'm',
          answers: [{ type: 'refusal', name: null }],
          usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
        });
        service.timeoutMs = 20;
        const result = await service.test('t1', 'g1', { text: 'hello' });
        expect(result.answer).toEqual({ type: 'refusal', name: null });
        expect(decide).toHaveBeenCalledWith('t1', 'g1', expect.any(Object), { timeoutMs: 20 });
      });
    });

    it('answers a generic reason for an unexpected failure, and logs its name only', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const { service, connections } = setup();
      connections.findOne.mockRejectedValue(new Error('connection lost while reading hello'));
      const answer = await service.test('t1', 'g1', { text: 'hello' });
      expect(answer).toMatchObject({ ok: false, result: null, error: 'The check failed' });
      expect(warn).toHaveBeenCalledWith('Guardrail test failed unexpectedly: Error');
    });

    it('answers 404 for a connection of another tenant, and 400 for an invalid body', async () => {
      const { service } = setup(null);
      await expect(service.test('t2', 'g1', { text: 'hello' })).rejects.toThrow(NotFoundException);
      await expect(service.test('t1', 'g1', { text: '' })).rejects.toThrow('Enter a text');
    });
  });

  it('describes each reason in a short sentence', () => {
    const describe = (reason: string) => describeCheckError(new GuardrailCheckError(reason));
    expect(describe('timeout')).toBe('The guardrail did not answer in time');
    expect(describe('network')).toBe('The guardrail could not be reached');
    expect(describe('unreadable')).toContain('could not read');
    expect(describe('invalid_settings')).toContain('save them again');
    expect(describe('http_404')).toContain('HTTP 404');
    expect(describe('http_500')).toBe('The guardrail answered an error (HTTP 500)');
    expect(describe('something_else')).toBe('The check failed');
    expect(describeCheckError(new Error('boom'))).toBe('The check failed');
    expect(describeCheckError(new GuardrailCheckError('timeout'), 'decision model')).toBe(
      'The decision model did not answer in time',
    );
    expect(describeCheckError(new GuardrailCheckError('http_503'), 'decision model')).toBe(
      'The decision model answered an error (HTTP 503)',
    );
  });
});
