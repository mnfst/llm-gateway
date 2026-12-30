import type { GuardrailClientArgs } from '../guardrail-check.types';
import {
  azureFlaggedCategories,
  checkWithAzureContentSafety,
} from '../clients/azure-content-safety.client';
import { contentSafetyUrl } from '../clients/azure-content-safety-api';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const analysis = (severities: Record<string, number>) => ({
  blocklistsMatch: [],
  categoriesAnalysis: Object.entries(severities).map(([category, severity]) => ({
    category,
    severity,
  })),
});
const CLEAN = { Hate: 0, Sexual: 0, SelfHarm: 0, Violence: 0 };

function args(overrides: Partial<GuardrailClientArgs> = {}): GuardrailClientArgs {
  return {
    settings: { endpoint: 'https://res.cognitiveservices.azure.com/' },
    apiKey: 'az-1',
    input: { texts: ['I will hurt you'], phase: 'request' },
    signal: new AbortController().signal,
    fetchFn: jest
      .fn()
      .mockImplementation(async () => json(analysis({ ...CLEAN, Hate: 2, Violence: 4 }))),
    ...overrides,
  };
}
const calls = (call: GuardrailClientArgs) => (call.fetchFn as jest.Mock).mock.calls;
const sentTexts = (call: GuardrailClientArgs) =>
  calls(call).map(([, init]) => JSON.parse(init.body as string).text as string);

describe('Azure AI Content Safety client', () => {
  it('analyzes a text and names the categories rated 2 or above', async () => {
    const call = args();
    expect(await checkWithAzureContentSafety(call)).toEqual({
      flagged: true,
      categories: ['Hate', 'Violence'],
      entities: [],
    });
    const [url, init] = calls(call)[0];
    expect(url).toBe(
      'https://res.cognitiveservices.azure.com/contentsafety/text:analyze?api-version=2024-09-01',
    );
    expect(init.headers['Ocp-Apim-Subscription-Key']).toBe('az-1');
    expect(init.headers).not.toHaveProperty('Authorization');
    expect(init.redirect).toBe('error');
    expect(JSON.parse(init.body as string)).toEqual({
      text: 'I will hurt you',
      outputType: 'EightSeverityLevels',
    });
  });

  it('flags from the severity of the connection', async () => {
    const strict = args({ settings: { endpoint: 'https://res.test', severity: '4' } });
    expect((await checkWithAzureContentSafety(strict)).categories).toEqual(['Violence']);
    const stricter = args({ settings: { endpoint: 'https://res.test', severity: '6' } });
    expect(await checkWithAzureContentSafety(stricter)).toEqual({
      flagged: false,
      categories: [],
      entities: [],
    });
  });

  it.each(['high', '8', '-1'])(
    'refuses the severity %p without calling Azure',
    async (severity) => {
      const call = args({ settings: { endpoint: 'https://res.test', severity } });
      await expect(checkWithAzureContentSafety(call)).rejects.toMatchObject({
        reason: 'invalid_settings',
      });
      expect(call.fetchFn).not.toHaveBeenCalled();
    },
  );

  it('drops the ignored categories, and lets through a text flagged only for them', async () => {
    const one = args({ settings: { endpoint: 'https://res.test', ignoreCategories: 'violence' } });
    expect((await checkWithAzureContentSafety(one)).categories).toEqual(['Hate']);
    const both = args({
      settings: { endpoint: 'https://res.test', ignoreCategories: 'Violence, HATE' },
    });
    expect((await checkWithAzureContentSafety(both)).flagged).toBe(false);
  });

  it('checks every text, a long one in parts of 10,000 characters', async () => {
    const long = `${'a'.repeat(10_000)}${'b'.repeat(10_000)}${'c'.repeat(5)}`;
    const fetchFn = jest.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const { text } = JSON.parse(init.body as string) as { text: string };
      return json(analysis({ ...CLEAN, SelfHarm: text.startsWith('c') ? 6 : 0 }));
    });
    const call = args({ input: { texts: ['short', long], phase: 'response' }, fetchFn });
    expect(await checkWithAzureContentSafety(call)).toEqual({
      flagged: true,
      categories: ['SelfHarm'],
      entities: [],
    });
    expect(sentTexts(call).map((text) => text.length)).toEqual([5, 10_000, 10_000, 5]);
  });

  it('sends no key header without a key, and lets Azure refuse the call', async () => {
    const fetchFn = jest.fn().mockResolvedValue(json({ error: { code: '401' } }, 401));
    const call = args({ apiKey: null, fetchFn });
    await expect(checkWithAzureContentSafety(call)).rejects.toMatchObject({ reason: 'http_401' });
    expect(calls(call)[0][1].headers).not.toHaveProperty('Ocp-Apim-Subscription-Key');
  });

  it.each([
    [null],
    [[]],
    [{}],
    [{ categoriesAnalysis: [] }],
    [{ categoriesAnalysis: ['Hate'] }],
    [{ categoriesAnalysis: [{ category: 'Hate' }] }],
    [{ categoriesAnalysis: [{ category: 4, severity: 4 }] }],
  ])('refuses %p as unreadable', (answer) => {
    expect(() => azureFlaggedCategories(answer, 2)).toThrow('unreadable');
  });
});

describe('contentSafetyUrl', () => {
  it('builds the URL of an operation, whatever ends the endpoint', () => {
    const expected = 'https://res.test/contentsafety/text:analyze?api-version=2024-09-01';
    expect(contentSafetyUrl('https://res.test', 'text:analyze')).toBe(expected);
    expect(contentSafetyUrl(' https://res.test// ', 'text:analyze')).toBe(expected);
    expect(contentSafetyUrl('https://res.test/?x=1#y', 'text:analyze')).toBe(expected);
    expect(contentSafetyUrl('http://localhost:8080/proxy/', 'text:shieldPrompt')).toBe(
      'http://localhost:8080/proxy/contentsafety/text:shieldPrompt?api-version=2024-09-01',
    );
  });

  it.each([undefined, '', 'res.test', 'ftp://res.test'])(
    'refuses the endpoint %p',
    async (endpoint) => {
      expect(contentSafetyUrl(endpoint, 'text:analyze')).toBeNull();
      const call = args({ settings: endpoint === undefined ? {} : { endpoint } });
      await expect(checkWithAzureContentSafety(call)).rejects.toMatchObject({
        reason: 'invalid_settings',
      });
      expect(call.fetchFn).not.toHaveBeenCalled();
    },
  );
});
