import type { GuardrailClientArgs } from '../guardrail-check.types';
import {
  bedrockCategories,
  checkWithBedrockGuardrails,
  parseBedrockAnswer,
} from '../clients/bedrock-guardrails.client';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const ASSESSMENTS = [
  {
    topicPolicy: {
      topics: [
        { name: 'Investment advice', type: 'DENY', action: 'BLOCKED' },
        { name: 'Weather', type: 'DENY', action: 'NONE' },
      ],
    },
    contentPolicy: {
      filters: [
        { type: 'HATE', confidence: 'HIGH', action: 'BLOCKED', detected: true },
        { type: 'INSULTS', confidence: 'LOW', action: 'BLOCKED', detected: false },
      ],
    },
    wordPolicy: {
      customWords: [{ match: 'acme', action: 'BLOCKED' }, 'noise'],
      managedWordLists: [{ match: 'damn', type: 'PROFANITY', action: 'BLOCKED' }],
    },
    sensitiveInformationPolicy: {
      piiEntities: [{ type: 'EMAIL', match: 'a@b.co', action: 'ANONYMIZED' }],
      regexes: [{ name: 'order-id', match: 'A-1', action: 'BLOCKED' }],
    },
  },
  { topicPolicy: { topics: [{ name: 'Investment advice', action: 'BLOCKED' }] } },
  { contentPolicy: 'unexpected', wordPolicy: { customWords: 'unexpected' } },
  'noise',
];

function args(overrides: Partial<GuardrailClientArgs> = {}): GuardrailClientArgs {
  return {
    settings: { region: 'us-east-1', guardrailId: 'abc123def456', guardrailVersion: 'DRAFT' },
    apiKey: 'bedrock-key',
    input: { texts: ['buy this stock', 'now'], phase: 'request' },
    signal: new AbortController().signal,
    fetchFn: jest
      .fn()
      .mockResolvedValue(json({ action: 'GUARDRAIL_INTERVENED', assessments: ASSESSMENTS })),
    ...overrides,
  };
}

describe('Amazon Bedrock Guardrails client', () => {
  it('applies the guardrail of the connection to the texts', async () => {
    const call = args();
    expect(await checkWithBedrockGuardrails(call)).toEqual({
      flagged: true,
      // A custom word comes from the text: the label says one was found, not which.
      categories: ['Investment advice', 'HATE', 'Custom word', 'PROFANITY', 'EMAIL', 'order-id'],
      entities: [],
    });
    const [url, init] = (call.fetchFn as jest.Mock).mock.calls[0];
    expect(url).toBe(
      'https://bedrock-runtime.us-east-1.amazonaws.com/guardrail/abc123def456/version/DRAFT/apply',
    );
    expect(init.headers.Authorization).toBe('Bearer bedrock-key');
    expect(init.redirect).toBe('error');
    expect(JSON.parse(init.body as string)).toEqual({
      source: 'INPUT',
      content: [{ text: { text: 'buy this stock' } }, { text: { text: 'now' } }],
    });
  });

  it('checks an answer as an output', async () => {
    const call = args({
      settings: { region: 'eu-west-3', guardrailId: 'g1', guardrailVersion: '12' },
      input: { texts: ['sure'], phase: 'response', userText: 'hi' },
      fetchFn: jest.fn().mockResolvedValue(json({ action: 'NONE', assessments: [] })),
    });
    expect(await checkWithBedrockGuardrails(call)).toEqual({
      flagged: false,
      categories: [],
      entities: [],
    });
    const [url, init] = (call.fetchFn as jest.Mock).mock.calls[0];
    expect(url).toBe(
      'https://bedrock-runtime.eu-west-3.amazonaws.com/guardrail/g1/version/12/apply',
    );
    expect(JSON.parse(init.body as string).source).toBe('OUTPUT');
  });

  it.each([
    [{ region: 'evil.example/x', guardrailId: 'g1', guardrailVersion: '1' }],
    [{ region: 'us-east-1', guardrailId: '../other', guardrailVersion: '1' }],
    [{ region: 'us-east-1', guardrailId: 'g1', guardrailVersion: '1/../x' }],
    [{}],
  ])('never builds a URL from the settings %p', async (settings) => {
    const call = args({ settings });
    await expect(checkWithBedrockGuardrails(call)).rejects.toMatchObject({
      reason: 'invalid_settings',
    });
    expect(call.fetchFn).not.toHaveBeenCalled();
  });

  it('reads an answer without assessments', () => {
    expect(parseBedrockAnswer({ action: 'GUARDRAIL_INTERVENED' })).toEqual({
      flagged: true,
      categories: [],
      entities: [],
    });
    expect(bedrockCategories({ not: 'a list' })).toEqual([]);
  });

  it('names custom words once, and never by the word that matched', () => {
    const customWords = [
      { match: 'acme', action: 'BLOCKED' },
      { match: 'my-password-123', action: 'BLOCKED' },
      { match: 'let through', action: 'NONE' },
    ];
    const categories = bedrockCategories([{ wordPolicy: { customWords } }]);
    expect(categories).toEqual(['Custom word']);
    expect(bedrockCategories([{ wordPolicy: { customWords: [customWords[2]] } }])).toEqual([]);
  });

  it.each([[null], [[]], [{}], [{ action: 1 }]])('refuses %p as unreadable', (answer) => {
    expect(() => parseBedrockAnswer(answer)).toThrow('unreadable');
  });

  it('passes on the status of a refused call', async () => {
    const fetchFn = jest.fn().mockResolvedValue(json({ message: 'denied' }, 403));
    await expect(checkWithBedrockGuardrails(args({ fetchFn }))).rejects.toMatchObject({
      reason: 'http_403',
    });
  });
});
