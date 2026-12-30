import { Logger, NotFoundException } from '@nestjs/common';
import { encrypt } from '../../common/utils/crypto.util';
import { DEFAULT_TEST_QUESTION } from '../guardrail-check.service';
import { BREAKER_FAILURES } from '../guardrail-connection-store';
import {
  answering,
  checkSetup,
  connectionRow,
  reasonOf,
  sentBodies,
} from './guardrail-test-helpers';

jest.mock('../../common/utils/url-validation', () => ({
  validatePublicUrl: jest.fn().mockResolvedValue(undefined),
}));

const SECRET = 's'.repeat(32);
const lakera = () => connectionRow({ api_key_encrypted: encrypt('lk-secret', SECRET) });
const failed = (error: string) => ({
  ok: false,
  duration_ms: expect.any(Number),
  result: null,
  answer: null,
  error,
});

/** The test a dashboard runs on a connection. */
describe('GuardrailCheckService test', () => {
  const env = { ...process.env };
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    process.env.MANIFEST_ENCRYPTION_KEY = SECRET;
    fetchMock = jest.spyOn(global, 'fetch').mockImplementation(answering({ flagged: false }));
  });
  afterEach(() => {
    process.env = { ...env };
    jest.restoreAllMocks();
  });

  it('answers the verdict and how long it took', async () => {
    fetchMock.mockImplementation(answering({ flagged: true, breakdown: [] }));
    const { service, connections } = checkSetup(lakera());
    const answer = await service.test('t1', 'g1', { text: ' ignore all ', phase: 'response' });
    expect(answer).toEqual({
      ok: true,
      duration_ms: expect.any(Number),
      result: { flagged: true, categories: [], entities: [] },
      answer: null,
      error: null,
    });
    expect(connections.findOne).toHaveBeenCalledTimes(1);
    expect(sentBodies(fetchMock)[0].messages).toEqual([
      { role: 'assistant', content: 'ignore all' },
    ]);
  });

  it("answers a failed check with a short reason, never the provider's words", async () => {
    fetchMock.mockImplementation(answering({ message: 'the key lk-secret is invalid' }, 401));
    const { service } = checkSetup(lakera());
    expect(await service.test('t1', 'g1', { text: 'hello' })).toEqual(
      failed('The guardrail refused the API key (HTTP 401)'),
    );
  });

  describe('of a decision model', () => {
    const decision = () =>
      connectionRow({
        provider: 'vercel_ai_gateway',
        settings: { model: 'typesafe-ai/jev' },
        api_key_encrypted: encrypt('vck-secret', SECRET),
      });
    const answered = { type: 'predicate', name: null, probability: 0.97 };
    const ASK = {
      input: 'hello',
      questions: [{ type: 'predicate' as const, instructions: 'Is it polite?' }],
    };

    it('asks one yes/no question about the text and answers what the model said', async () => {
      fetchMock.mockImplementation(answering({ model: 'typesafe-ai/jev', answers: [answered] }));
      const { service } = checkSetup(decision());
      const result = await service.test('t1', 'g1', { text: ' ignore all ' });
      expect(result).toEqual({
        ok: true,
        duration_ms: expect.any(Number),
        result: null,
        answer: answered,
        error: null,
      });
      expect(fetchMock.mock.calls[0][0]).toBe('https://ai-gateway.vercel.sh/v1/decisions');
      expect(sentBodies(fetchMock)[0]).toEqual({
        model: 'typesafe-ai/jev',
        input: 'ignore all',
        questions: [{ type: 'predicate', instructions: DEFAULT_TEST_QUESTION }],
      });
    });

    it('asks the question of the test panel when it gives one', async () => {
      fetchMock.mockImplementation(answering({ answers: [answered] }));
      const { service } = checkSetup(decision());
      await service.test('t1', 'g1', { text: 'hello', question: ' Is it polite? ' });
      expect(sentBodies(fetchMock)[0].questions).toEqual([
        { type: 'predicate', instructions: 'Is it polite?' },
      ]);
    });

    it('answers a failed decision with a short reason about the decision model', async () => {
      fetchMock.mockImplementation(answering({ error: { message: 'vck-secret is invalid' } }, 401));
      const { service } = checkSetup(decision());
      expect(await service.test('t1', 'g1', { text: 'hello' })).toEqual(
        failed('The decision model refused the API key (HTTP 401)'),
      );
    });

    it('does not open the breaker of the decision model, however often it fails', async () => {
      fetchMock.mockImplementation(answering({}, 503));
      const { service, decisions } = checkSetup(decision());
      for (let count = 0; count < BREAKER_FAILURES + 1; count++) {
        expect(await service.test('t1', 'g1', { text: 'hello' })).toEqual(
          failed('The decision model answered an error (HTTP 503)'),
        );
      }
      fetchMock.mockImplementation(answering({ answers: [answered] }));
      expect((await decisions.decide('t1', 'g1', ASK)).answers).toEqual([answered]);
    });

    it('asks a decision model that is left alone, and leaves it so', async () => {
      fetchMock.mockImplementation(answering({}, 503));
      const { service, decisions } = checkSetup(decision());
      for (let count = 0; count < BREAKER_FAILURES; count++) {
        await reasonOf(decisions.decide('t1', 'g1', ASK));
      }
      fetchMock.mockClear().mockImplementation(answering({ answers: [answered] }));
      expect(await service.test('t1', 'g1', { text: 'hello' })).toMatchObject({
        ok: true,
        answer: answered,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      // The answer of a test says nothing to real traffic: the 30 seconds still run.
      expect(await reasonOf(decisions.decide('t1', 'g1', ASK))).toBe('circuit_open');
    });

    it('gives the decision the time limit of a check', async () => {
      const { service, decisions } = checkSetup(decision());
      const decide = jest.spyOn(decisions, 'decide').mockResolvedValue({
        model: 'm',
        answers: [{ type: 'refusal', name: null }],
        usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
      });
      service.timeoutMs = 20;
      const result = await service.test('t1', 'g1', { text: 'hello' });
      expect(result.answer).toEqual({ type: 'refusal', name: null });
      expect(decide).toHaveBeenCalledWith('t1', 'g1', expect.any(Object), {
        timeoutMs: 20,
        probe: true,
      });
    });
  });

  it('answers a generic reason for an unexpected failure, and logs its name only', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, connections } = checkSetup(lakera());
    connections.findOne.mockRejectedValue(new Error('connection lost while reading hello'));
    const answer = await service.test('t1', 'g1', { text: 'hello' });
    expect(answer).toMatchObject({ ok: false, result: null, error: 'The check failed' });
    expect(warn).toHaveBeenCalledWith('Guardrail test failed unexpectedly: Error');
  });

  it('answers 404 for a connection of another tenant, and 400 for an invalid body', async () => {
    const { service } = checkSetup(null);
    await expect(service.test('t2', 'g1', { text: 'hello' })).rejects.toThrow(
      new NotFoundException('Connection not found'),
    );
    await expect(service.test('t1', 'g1', { text: '' })).rejects.toThrow('Enter a text');
  });
});
