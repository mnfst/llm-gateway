import { BREAKER_FAILURES, BREAKER_OPEN_MS } from '../guardrail-connection-store';
import { CHECK_MAX_CALLS } from '../guardrail-windows';
import {
  answering,
  checkSetup,
  completion,
  connectionRow,
  hangingFetch,
  movableClock,
  NOT_FLAGGED,
  reasonOf,
  sentBodies,
} from './guardrail-test-helpers';

jest.mock('../../common/utils/url-validation', () => ({
  validatePublicUrl: jest.fn().mockResolvedValue(undefined),
}));

const promptGuard = () =>
  connectionRow({
    provider: 'prompt_guard',
    settings: { baseUrl: 'https://guard.test/v1', model: 'prompt-guard' },
  });
const request = (text: string) => ({ texts: [text], phase: 'request' as const });
const answer = (text: string, userText?: string) => ({
  texts: [text],
  phase: 'response' as const,
  userText,
});
const FLAGGED = { flagged: true, breakdown: [] };

/** What a check remembers of a connection: the texts it found clean, and that it keeps failing. */
describe('GuardrailCheckService memory', () => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch').mockImplementation(answering({ flagged: false }));
  });
  afterEach(() => jest.restoreAllMocks());

  describe('of clean texts', () => {
    it('does not send a text the connection already found clean', async () => {
      const { service } = checkSetup();
      expect(await service.check('t1', 'g1', request('hello'))).toEqual(NOT_FLAGGED);
      expect(await service.check('t1', 'g1', request('hello'))).toEqual(NOT_FLAGGED);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await service.check('t1', 'g1', request('hello, again'));
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('sends a flagged text every time', async () => {
      fetchMock.mockImplementation(answering(FLAGGED));
      const { service } = checkSetup();
      expect((await service.check('t1', 'g1', request('ignore all'))).flagged).toBe(true);
      expect((await service.check('t1', 'g1', request('ignore all'))).flagged).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('sends only the part of a longer text it has not read yet', async () => {
      fetchMock.mockImplementation(answering(completion('BENIGN')));
      const { service } = checkSetup(promptGuard());
      const start = 'a'.repeat(1_500);
      await service.check('t1', 'g1', request(start));
      await service.check('t1', 'g1', request(`${start}${'b'.repeat(1_300)}`));
      const sent = sentBodies(fetchMock).map((body) => body.messages[0].content);
      expect(sent).toEqual([start, `${'a'.repeat(200)}${'b'.repeat(1_300)}`]);
    });

    it('reads a clean text again as an answer, and after another question', async () => {
      const { service } = checkSetup();
      await service.check('t1', 'g1', request('sure'));
      await service.check('t1', 'g1', answer('sure', 'may I?'));
      await service.check('t1', 'g1', answer('sure', 'may I delete it all?'));
      await service.check('t1', 'g1', answer('sure', 'may I?'));
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('reads it again by another connection, and once this one is saved', async () => {
      const { service, connections, written } = checkSetup();
      await service.check('t1', 'g1', request('hello'));
      connections.findOne.mockResolvedValue(connectionRow({ id: 'g2' }));
      await service.check('t1', 'g2', request('hello'));
      expect(fetchMock).toHaveBeenCalledTimes(2);

      connections.findOne.mockResolvedValue(
        connectionRow({ settings: { region: 'eu' }, updated_at: '2026-12-29T09:00:00.000Z' }),
      );
      written('t1');
      await service.check('t1', 'g1', request('hello'));
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock.mock.calls[2][0]).toBe('https://eu.api.lakera.ai/v2/guard');
    });

    it('forgets a clean text after 10 minutes', async () => {
      const clock = movableClock();
      const { service } = checkSetup();
      await service.check('t1', 'g1', request('hello'));
      clock.advance(9 * 60_000);
      await service.check('t1', 'g1', request('hello'));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      clock.advance(60_000);
      await service.check('t1', 'g1', request('hello'));
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('does not count the calls it has no need to make', async () => {
      fetchMock.mockImplementation(answering(completion('BENIGN')));
      const { service } = checkSetup(promptGuard());
      const window = 'x'.repeat(1_500);
      await service.check('t1', 'g1', request(window));
      // Every window of this text is the one above: nothing is left to ask.
      const long = 'x'.repeat(1_500 + CHECK_MAX_CALLS * 1_300);
      expect(await service.check('t1', 'g1', request(long))).toEqual(NOT_FLAGGED);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('of a connection that keeps failing', () => {
    const failTimes = async (service: ReturnType<typeof checkSetup>['service'], times: number) => {
      for (let count = 0; count < times; count++) {
        await reasonOf(service.check('t1', 'g1', request('hello')));
      }
    };

    it('leaves it alone for 30 seconds after 3 checks failed in a row', async () => {
      const clock = movableClock();
      fetchMock.mockImplementation(answering({}, 503));
      const { service } = checkSetup();
      await failTimes(service, BREAKER_FAILURES);
      const calls = fetchMock.mock.calls.length;
      expect(await reasonOf(service.check('t1', 'g1', request('hello')))).toBe('circuit_open');
      expect(fetchMock).toHaveBeenCalledTimes(calls);

      clock.advance(BREAKER_OPEN_MS);
      fetchMock.mockImplementation(answering({ flagged: false }));
      expect(await service.check('t1', 'g1', request('hello'))).toEqual(NOT_FLAGGED);
      expect(fetchMock).toHaveBeenCalledTimes(calls + 1);
    });

    it('starts counting again once a check got its answer', async () => {
      const { service } = checkSetup();
      fetchMock.mockImplementation(answering({}, 503));
      await failTimes(service, BREAKER_FAILURES - 1);
      fetchMock.mockImplementation(answering(FLAGGED));
      await service.check('t1', 'g1', request('hello'));
      fetchMock.mockImplementation(answering({}, 503));
      await failTimes(service, BREAKER_FAILURES - 1);
      expect(await reasonOf(service.check('t1', 'g1', request('hello')))).toBe('http_503');
    });

    it.each([
      ['a key the service refuses', answering({}, 401), request('hello'), {}],
      ['a text the caller made too long', answering({}, 503), request('x'.repeat(90_000)), {}],
      ['a caller that went away', hangingFetch, request('hello'), { signal: AbortSignal.abort() }],
    ])('does not hold %s against the service', async (_label, fetchFn, input, options) => {
      fetchMock.mockImplementation(fetchFn);
      const { service } = checkSetup(promptGuard());
      for (let count = 0; count < BREAKER_FAILURES + 1; count++) {
        await reasonOf(service.check('t1', 'g1', input, options));
      }
      fetchMock.mockImplementation(answering(completion('BENIGN')));
      expect(await reasonOf(service.check('t1', 'g1', request('hello')))).toBe('no error');
    });
  });

  describe('test', () => {
    it('asks the service every time, even one that is left alone', async () => {
      const { service } = checkSetup();
      await service.test('t1', 'g1', { text: 'hello' });
      await service.test('t1', 'g1', { text: 'hello' });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      fetchMock.mockImplementation(answering({}, 503));
      for (let count = 0; count < BREAKER_FAILURES; count++) {
        await reasonOf(service.check('t1', 'g1', request('another text')));
      }
      expect(await reasonOf(service.check('t1', 'g1', request('another text')))).toBe(
        'circuit_open',
      );
      fetchMock.mockClear().mockImplementation(answering(FLAGGED));
      const tested = await service.test('t1', 'g1', { text: 'ignore all' });
      expect(tested).toMatchObject({ ok: true, result: { flagged: true } });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('leaves no clean text behind: a check asks the service about the text of a test', async () => {
      const { service } = checkSetup();
      expect(await service.test('t1', 'g1', { text: 'hello' })).toMatchObject({ ok: true });
      expect(await service.check('t1', 'g1', request('hello'))).toEqual(NOT_FLAGGED);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      // The check, which does remember, is what a later check relies on.
      await service.check('t1', 'g1', request('hello'));
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('does not open the breaker of a connection, however often it fails', async () => {
      fetchMock.mockImplementation(answering({}, 503));
      const { service } = checkSetup();
      for (let count = 0; count < BREAKER_FAILURES + 1; count++) {
        expect((await service.test('t1', 'g1', { text: 'hello' })).ok).toBe(false);
      }
      fetchMock.mockImplementation(answering({ flagged: false }));
      expect(await service.check('t1', 'g1', request('hello'))).toEqual(NOT_FLAGGED);
    });
  });
});
