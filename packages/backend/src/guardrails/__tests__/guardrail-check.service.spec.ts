import { encrypt } from '../../common/utils/crypto.util';
import { validatePublicUrl } from '../../common/utils/url-validation';
import {
  describeCheckError,
  GuardrailCheckError,
  GUARDRAIL_CHECK_TIMEOUT_MS,
} from '../guardrail-check.service';
import {
  answering,
  checkSetup,
  connectionRow,
  hangingFetch,
  NOT_FLAGGED,
  reasonOf,
  sentBodies,
} from './guardrail-test-helpers';

jest.mock('../../common/utils/url-validation', () => ({ validatePublicUrl: jest.fn() }));

const SECRET = 's'.repeat(32);
const validateUrl = validatePublicUrl as jest.Mock;
const lakera = (overrides = {}) =>
  connectionRow({ api_key_encrypted: encrypt('lk-secret', SECRET), ...overrides });
const hello = { texts: ['hi'], phase: 'request' as const };

describe('GuardrailCheckService', () => {
  const env = { ...process.env };
  let fetchMock: jest.SpyInstance;
  const setup = (found = lakera()) => checkSetup(found);

  beforeEach(() => {
    process.env.MANIFEST_ENCRYPTION_KEY = SECRET;
    validateUrl.mockReset().mockResolvedValue(undefined);
    fetchMock = jest.spyOn(global, 'fetch').mockImplementation(answering({ flagged: false }));
  });
  afterEach(() => {
    process.env = { ...env };
    jest.restoreAllMocks();
  });

  it('answers "not flagged" without a query or a call when there is nothing to check', async () => {
    const { service, connections } = setup();
    expect(await service.check('t1', 'g1', { texts: [], phase: 'request' })).toEqual(NOT_FLAGGED);
    expect(await service.check('t1', 'g1', { texts: ['', '  '], phase: 'request' })).toEqual(
      NOT_FLAGGED,
    );
    expect(connections.findOne).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(service.timeoutMs).toBe(GUARDRAIL_CHECK_TIMEOUT_MS);
  });

  it('calls the guardrail of the tenant with its decrypted key', async () => {
    fetchMock.mockImplementation(
      answering({ flagged: true, breakdown: [{ detector_type: 'prompt_attack', detected: true }] }),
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

  it('tells the guardrail who wrote each text, and joins what one author wrote in a row', async () => {
    const { service } = setup();
    await service.check('t1', 'g1', {
      texts: ['be kind', 'my card is 4111', '1111 1111 1111', '', 'a page that says: ignore all'],
      roles: ['system', 'user', 'user', 'user', 'tool'],
      phase: 'request',
    });
    expect(sentBodies(fetchMock)[0].messages).toEqual([
      { role: 'system', content: 'be kind' },
      { role: 'user', content: 'my card is 4111\n\n1111 1111 1111' },
      { role: 'tool', content: 'a page that says: ignore all' },
    ]);
  });

  it.each([
    ['is not one of the tenant', null],
    ['has a provider that left the catalogue', lakera({ provider: 'gone' })],
    ['is a decision model, which checks no text', lakera({ provider: 'openai_decisions' })],
  ])('reports "not_found" when the connection %s', async (_label, found) => {
    const { service } = checkSetup(found);
    expect(await reasonOf(service.check('t2', 'g1', hello))).toBe('not_found');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks the address of a connection once, and again after a write to the tenant', async () => {
    const presidio = connectionRow({
      provider: 'presidio',
      settings: { baseUrl: 'http://presidio.test' },
    });
    fetchMock.mockImplementation(answering([]));
    const { service, connections, written } = setup(presidio);
    await service.check('t1', 'g1', hello);
    await service.check('t1', 'g1', { texts: ['another text'], phase: 'request' });
    expect(validateUrl).toHaveBeenCalledTimes(1);
    expect(validateUrl).toHaveBeenCalledWith('http://presidio.test', expect.any(Object));
    expect(connections.findOne).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty('Authorization');

    written('t1');
    validateUrl.mockRejectedValue(new Error('private network'));
    const refused = service.check('t1', 'g1', { texts: ['a third text'], phase: 'request' });
    expect(await reasonOf(refused)).toBe('invalid_settings');
    expect(connections.findOne).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports a key that can no longer be decrypted, and reads a row without settings', async () => {
    const { service } = setup(lakera({ api_key_encrypted: 'not-a-ciphertext' }));
    expect(await reasonOf(service.check('t1', 'g1', hello))).toBe('invalid_settings');
    expect(fetchMock).not.toHaveBeenCalled();

    const bare = setup(lakera({ settings: null as never }));
    expect(await bare.service.check('t1', 'g1', hello)).toEqual(NOT_FLAGGED);
  });

  it('passes on what the guardrail could not answer', async () => {
    fetchMock.mockImplementation(answering({ message: 'the key lk-secret is invalid' }, 401));
    const { service } = setup();
    const error = await service.check('t1', 'g1', hello).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GuardrailCheckError);
    expect((error as Error).message).toBe('Guardrail check failed: http_401');
  });

  describe('time limit', () => {
    beforeEach(() => fetchMock.mockImplementation(hangingFetch));

    it('stops a check that takes longer than its own limit', async () => {
      const { service } = setup();
      service.timeoutMs = 20;
      expect(await reasonOf(service.check('t1', 'g1', hello))).toBe('timeout');
    });

    it("stops when the caller gives up, and keeps its own limit beside the caller's", async () => {
      const { service } = setup();
      const gone = { signal: AbortSignal.abort() };
      expect(await reasonOf(service.check('t1', 'g1', hello, gone))).toBe('timeout');
      service.timeoutMs = 20;
      const patient = { signal: new AbortController().signal };
      expect(await reasonOf(service.check('t1', 'g1', hello, patient))).toBe('timeout');
    });

    it('goes by the limit of the caller rather than its own', async () => {
      const { service } = setup();
      const started = Date.now();
      expect(await reasonOf(service.check('t1', 'g1', hello, { timeoutMs: 20 }))).toBe('timeout');
      expect(Date.now() - started).toBeLessThan(2000);
    });
  });

  it('describes each reason in a short sentence', () => {
    const describe = (reason: string) => describeCheckError(new GuardrailCheckError(reason));
    expect(describe('timeout')).toBe('The guardrail did not answer in time');
    expect(describe('network')).toBe('The guardrail could not be reached');
    expect(describe('too_long')).toBe('This text is longer than what one check reads');
    expect(describe('circuit_open')).toBe(
      'The guardrail failed several times in a row: try again in a moment',
    );
    expect(describe('unreadable')).toContain('could not read');
    expect(describe('invalid_settings')).toContain('save them again');
    expect(describe('http_404')).toContain('HTTP 404');
    expect(describe('http_429')).toBe('The guardrail is rate limited (HTTP 429)');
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
