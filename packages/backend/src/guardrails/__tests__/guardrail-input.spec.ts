import { BadRequestException } from '@nestjs/common';
import { GUARDRAIL_LIMITS } from 'manifest-shared';
import { isSelfHosted } from '../../common/utils/detect-self-hosted';
import { validatePublicUrl } from '../../common/utils/url-validation';
import {
  assertApiKeyPresent,
  assertKeyFollowsAddress,
  parseApiKey,
  parseBody,
  parseName,
  parseSettings,
  parseTestBody,
  urlSettingsProblems,
} from '../guardrail-input';

jest.mock('../../common/utils/url-validation', () => ({ validatePublicUrl: jest.fn() }));
jest.mock('../../common/utils/detect-self-hosted', () => ({ isSelfHosted: jest.fn() }));

const validateUrl = validatePublicUrl as jest.Mock;
const selfHosted = isSelfHosted as jest.Mock;

const response = async (run: Promise<unknown>) =>
  run.then(
    () => null,
    (error: BadRequestException) => error.getResponse() as Record<string, unknown>,
  );

describe('guardrail input', () => {
  beforeEach(() => {
    validateUrl.mockReset().mockResolvedValue(undefined);
    selfHosted.mockReset().mockReturnValue(false);
  });

  it('wants a JSON object as a body', () => {
    expect(parseBody({ a: 1 })).toEqual({ a: 1 });
    for (const body of [null, undefined, 'text', [1]]) {
      expect(() => parseBody(body)).toThrow('Send a JSON object');
    }
  });

  it('trims a name and bounds its length', () => {
    expect(parseName('  PII check ')).toBe('PII check');
    expect(() => parseName('   ')).toThrow('Give the connection a name');
    expect(() => parseName(12)).toThrow('Give the connection a name');
    expect(() => parseName('x'.repeat(GUARDRAIL_LIMITS.name + 1))).toThrow('at most 60');
    expect(parseName('x'.repeat(GUARDRAIL_LIMITS.name))).toHaveLength(60);
  });

  it('keeps the settings the provider declares, trimmed, without the empty ones', async () => {
    const settings = await parseSettings('presidio', {
      baseUrl: ' https://presidio.test ',
      language: '  ',
      scoreThreshold: null,
      apiKey: 'not a setting',
      extra: { nested: true },
    });
    expect(settings).toEqual({ baseUrl: 'https://presidio.test' });
    expect(validateUrl).toHaveBeenCalledWith('https://presidio.test', { allowPrivate: false });
  });

  it('lets a self-hosted install reach private addresses', async () => {
    selfHosted.mockReturnValue(true);
    await parseSettings('presidio', { baseUrl: 'http://localhost:5002' });
    expect(validateUrl).toHaveBeenCalledWith('http://localhost:5002', { allowPrivate: true });
  });

  it('refuses settings that are not an object of texts', async () => {
    await expect(parseSettings('presidio', 'baseUrl')).rejects.toThrow(
      'settings must be an object',
    );
    await expect(parseSettings('presidio', { baseUrl: 5 })).rejects.toThrow(
      'Analyzer URL must be text',
    );
  });

  it('names every setting in fault', async () => {
    const body = await response(parseSettings('bedrock_guardrails', { guardrailId: 'a b' }));
    expect(body).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message:
        'Region is required. Guardrail ID holds letters and digits only. Version is required',
      problems: {
        region: 'Region is required',
        guardrailId: 'Guardrail ID holds letters and digits only',
        guardrailVersion: 'Version is required',
      },
    });
    expect(validateUrl).not.toHaveBeenCalled();
  });

  it('refuses a URL the gateway must not call', async () => {
    validateUrl.mockRejectedValue(new Error('URLs pointing to private networks are not allowed'));
    const body = await response(
      parseSettings('llama_guard', { baseUrl: 'https://10.0.0.1/v1', model: 'm' }),
    );
    expect(body?.problems).toEqual({
      baseUrl: 'URLs pointing to private networks are not allowed',
    });
  });

  it('checks only the URLs that are set', async () => {
    expect(await urlSettingsProblems('presidio', {})).toEqual({});
    expect(await urlSettingsProblems('lakera_guard', { region: 'eu' })).toEqual({});
    expect(validateUrl).not.toHaveBeenCalled();
  });

  describe('a stored key and the address it was entered for', () => {
    const stored = { baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-guard' };
    const moved = (next: Record<string, string>, from: Record<string, string> = stored) => {
      try {
        assertKeyFollowsAddress('llama_guard', from, next);
        return null;
      } catch (error) {
        return (error as BadRequestException).getResponse() as Record<string, unknown>;
      }
    };

    it('lets the settings change while the key goes to the same host', () => {
      expect(moved({ ...stored })).toBeNull();
      expect(moved({ baseUrl: 'https://api.groq.com/v2/', model: 'another-model' })).toBeNull();
      expect(moved({ baseUrl: 'HTTPS://API.GROQ.COM:443/openai/v1' })).toBeNull();
    });

    it.each([
      ['another host', 'https://evil.example/openai/v1'],
      ['a host that only starts the same', 'https://api.groq.com.evil.example/openai/v1'],
      ['plain http', 'http://api.groq.com/openai/v1'],
      ['another port', 'https://api.groq.com:8443/openai/v1'],
      ['the host as a user name', 'https://api.groq.com@evil.example/openai/v1'],
    ])('asks for the key again when the address moves to %s', (_label, baseUrl) => {
      expect(moved({ ...stored, baseUrl })).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'The address changed: enter the API key again',
        problems: { api_key: 'The address changed: enter the API key again' },
      });
    });

    it('asks for the key again when an address appears, goes, or cannot be read', () => {
      expect(moved(stored, {})).not.toBeNull();
      expect(moved({ model: 'llama-guard' })).not.toBeNull();
      expect(moved(stored, { baseUrl: 'not a url' })).not.toBeNull();
      expect(moved({}, {})).toBeNull();
    });

    it('never asks a service whose address is not a setting', () => {
      expect(() =>
        assertKeyFollowsAddress('lakera_guard', { region: 'eu' }, { region: 'us' }),
      ).not.toThrow();
    });
  });

  it('reads the API key of a connection', () => {
    expect(parseApiKey('lakera_guard', undefined)).toBeUndefined();
    expect(parseApiKey('lakera_guard', ' lk-1 ')).toBe('lk-1');
    expect(parseApiKey('llama_guard', '  ')).toBeNull();
    expect(parseApiKey('llama_guard', null)).toBeNull();
    expect(parseApiKey('presidio', 'ignored')).toBeNull();
    expect(() => parseApiKey('lakera_guard', 12)).toThrow('api_key must be text');
    expect(() => parseApiKey('lakera_guard', 'two words')).toThrow('does not look like an API key');
    expect(() => parseApiKey('lakera_guard', 'clé')).toThrow('does not look like an API key');
    expect(() => parseApiKey('lakera_guard', 'k'.repeat(4001))).toThrow(
      'does not look like an API key',
    );
  });

  it('wants a key for the providers that cannot be called without one', () => {
    expect(() => assertApiKeyPresent('lakera_guard', false)).toThrow('Lakera API key is required');
    expect(() => assertApiKeyPresent('lakera_guard', true)).not.toThrow();
    expect(() => assertApiKeyPresent('llama_guard', false)).not.toThrow();
    expect(() => assertApiKeyPresent('presidio', false)).not.toThrow();
  });

  it('reads the body of a test', () => {
    expect(parseTestBody({ text: ' hello ' })).toEqual({ text: 'hello', phase: 'request' });
    expect(parseTestBody({ text: 'hello', phase: 'response' }).phase).toBe('response');
    expect(() => parseTestBody(null)).toThrow('Send a JSON object');
    expect(() => parseTestBody({ text: ' ' })).toThrow('Enter a text');
    expect(() => parseTestBody({ text: 4 })).toThrow('Enter a text');
    expect(() => parseTestBody({ text: 'x'.repeat(8001) })).toThrow('at most 8000');
    expect(() => parseTestBody({ text: 'x', phase: 'both' })).toThrow('phase must be');
  });

  it('reads the question of a test, for a decision model', () => {
    expect(parseTestBody({ text: 'hello', question: ' Is it polite? ' })).toEqual({
      text: 'hello',
      phase: 'request',
      question: 'Is it polite?',
    });
    expect(parseTestBody({ text: 'hello', question: ' ' })).not.toHaveProperty('question');
    expect(parseTestBody({ text: 'hello', question: null })).not.toHaveProperty('question');
    expect(() => parseTestBody({ text: 'hello', question: 4 })).toThrow('question must be text');
    expect(() => parseTestBody({ text: 'hello', question: 'x'.repeat(501) })).toThrow(
      'at most 500',
    );
  });
});
