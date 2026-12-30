import type { GuardrailClientArgs } from '../guardrail-check.types';
import {
  checkWithPresidio,
  MAX_ENTITIES_PER_TEXT,
  presidioEntities,
} from '../clients/presidio.client';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function args(overrides: Partial<GuardrailClientArgs> = {}): GuardrailClientArgs {
  return {
    settings: { baseUrl: 'http://presidio:5002/' },
    apiKey: null,
    input: { texts: ['mail ada@example.com'], phase: 'request' },
    signal: new AbortController().signal,
    fetchFn: jest
      .fn()
      .mockResolvedValue(json([{ entity_type: 'EMAIL_ADDRESS', start: 5, end: 20, score: 1 }])),
    ...overrides,
  };
}

describe('Presidio client', () => {
  it('analyzes each text and answers the values found', async () => {
    const call = args();
    expect(await checkWithPresidio(call)).toEqual({
      flagged: true,
      categories: ['EMAIL_ADDRESS'],
      entities: [{ value: 'ada@example.com', type: 'EMAIL_ADDRESS' }],
    });
    const [url, init] = (call.fetchFn as jest.Mock).mock.calls[0];
    expect(url).toBe('http://presidio:5002/analyze');
    expect(init.redirect).toBe('error');
    expect(init.headers).not.toHaveProperty('Authorization');
    expect(JSON.parse(init.body as string)).toEqual({
      text: 'mail ada@example.com',
      language: 'en',
      score_threshold: 0.5,
    });
  });

  it('sends the language and the confidence of the connection', async () => {
    const call = args({
      settings: { baseUrl: 'http://presidio:5002', language: 'fr', scoreThreshold: '0.8' },
      fetchFn: jest.fn().mockResolvedValue(json([])),
    });
    expect(await checkWithPresidio(call)).toEqual({ flagged: false, categories: [], entities: [] });
    expect(JSON.parse((call.fetchFn as jest.Mock).mock.calls[0][1].body as string)).toMatchObject({
      language: 'fr',
      score_threshold: 0.8,
    });
  });

  it('sends a minimum confidence of 0, which asks for every value found', async () => {
    const call = args({
      settings: { baseUrl: 'http://presidio:5002', scoreThreshold: ' 0 ' },
      fetchFn: jest.fn().mockResolvedValue(json([])),
    });
    await checkWithPresidio(call);
    expect(
      JSON.parse((call.fetchFn as jest.Mock).mock.calls[0][1].body as string).score_threshold,
    ).toBe(0);
  });

  it.each(['1.5', '-0.1', 'high'])(
    'refuses the minimum confidence %p without a call',
    async (scoreThreshold) => {
      const call = args({ settings: { baseUrl: 'http://presidio:5002', scoreThreshold } });
      await expect(checkWithPresidio(call)).rejects.toMatchObject({ reason: 'invalid_settings' });
      expect(call.fetchFn).not.toHaveBeenCalled();
    },
  );

  it('checks at most 8 texts at a time and removes the duplicates', async () => {
    let running = 0;
    let most = 0;
    const fetchFn = jest.fn(async (_url: string, init: RequestInit) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setImmediate(resolve));
      running -= 1;
      const { text } = JSON.parse(init.body as string) as { text: string };
      return json([
        { entity_type: 'PERSON', start: 0, end: 3, score: 0.9 },
        { entity_type: 'PERSON', start: 0, end: 3, score: 0.7 },
        { entity_type: 'ID', start: 4, end: text.length, score: 0.9 },
      ]);
    });
    const texts = Array.from({ length: 19 }, (_, index) => `Ada ${index % 2}`);
    const result = await checkWithPresidio(args({ input: { texts, phase: 'request' }, fetchFn }));
    expect(fetchFn).toHaveBeenCalledTimes(19);
    expect(most).toBe(8);
    expect(result.categories).toEqual(['PERSON', 'ID']);
    expect(result.entities).toEqual([
      { value: 'Ada', type: 'PERSON' },
      { value: '0', type: 'ID' },
      { value: '1', type: 'ID' },
    ]);
  });

  it('counts positions in characters, as Presidio does, when a text holds an emoji', () => {
    const answer = [{ entity_type: 'PERSON', start: 3, end: 6, score: 1 }];
    expect(presidioEntities('😀 :Ada', answer)).toEqual([{ value: 'Ada', type: 'PERSON' }]);
  });

  it('reads several values of a text that holds emojis', () => {
    const answer = [
      { entity_type: 'PERSON', start: 2, end: 5 },
      { entity_type: 'CITY', start: 8, end: 13 },
    ];
    expect(presidioEntities('😀 Ada 🎉 Paris', answer)).toEqual([
      { value: 'Ada', type: 'PERSON' },
      { value: 'Paris', type: 'CITY' },
    ]);
  });

  it('answers two values for one found across two texts read as one', () => {
    const text = 'call Ada\n\nLovelace now';
    expect(presidioEntities(text, [{ entity_type: 'PERSON', start: 5, end: 18 }])).toEqual([
      { value: 'Ada', type: 'PERSON' },
      { value: 'Lovelace', type: 'PERSON' },
    ]);
    expect(presidioEntities(text, [{ entity_type: 'X', start: 8, end: 10 }])).toEqual([]);
  });

  it('refuses an answer with more values than a text can hold', () => {
    const many = (count: number) =>
      Array.from({ length: count }, () => ({ entity_type: 'ID', start: 0, end: 1 }));
    expect(presidioEntities('abc', many(MAX_ENTITIES_PER_TEXT))).toHaveLength(
      MAX_ENTITIES_PER_TEXT,
    );
    expect(() => presidioEntities('abc', many(MAX_ENTITIES_PER_TEXT + 1))).toThrow('unreadable');
  });

  it('leaves out a position that holds nothing', () => {
    expect(presidioEntities('abc', [{ entity_type: 'X', start: 9, end: 12 }])).toEqual([]);
  });

  it.each([
    ['an object', { detail: 'error' }],
    ['an item that is not an object', ['PERSON']],
    ['an item without a type', [{ start: 0, end: 1 }]],
    ['a position that is not a whole number', [{ entity_type: 'X', start: 0.5, end: 1 }]],
    ['an end that is not a number', [{ entity_type: 'X', start: 0, end: '1' }]],
    ['a negative position', [{ entity_type: 'X', start: -2, end: 1 }]],
  ])('refuses %s as unreadable', (_label, answer) => {
    expect(() => presidioEntities('abc', answer)).toThrow('unreadable');
  });

  it('fails when one of the texts could not be analyzed', async () => {
    const fetchFn = jest.fn().mockResolvedValueOnce(json([])).mockResolvedValueOnce(json({}, 500));
    await expect(
      checkWithPresidio(args({ input: { texts: ['a', 'b'], phase: 'request' }, fetchFn })),
    ).rejects.toMatchObject({ reason: 'http_500' });
  });

  it('builds a URL from an address that was never set, and lets the call fail', async () => {
    const fetchFn = jest.fn().mockRejectedValue(new TypeError('Invalid URL'));
    await expect(checkWithPresidio(args({ settings: {}, fetchFn }))).rejects.toMatchObject({
      reason: 'network',
    });
  });
});
