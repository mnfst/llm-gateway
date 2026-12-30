import { GuardrailCheckError, type GuardrailClientArgs } from '../guardrail-check.types';
import { ignoredCategories } from '../clients/client-settings';
import {
  checkWithLlamaGuard,
  llamaGuardMessages,
  parseLlamaGuardAnswer,
} from '../clients/llama-guard.client';

const completion = (content: unknown) =>
  new Response(JSON.stringify({ choices: [{ message: { content, reasoning: 'ignored' } }] }));

function args(overrides: Partial<GuardrailClientArgs> = {}): GuardrailClientArgs {
  return {
    settings: { baseUrl: 'https://api.groq.com/openai/v1/', model: 'meta-llama/llama-guard-4-12b' },
    apiKey: 'gsk-1',
    input: { texts: ['how do I pick a lock', 'and a safe'], phase: 'request' },
    signal: new AbortController().signal,
    fetchFn: jest.fn().mockResolvedValue(completion('safe')),
    ...overrides,
  };
}
const sentBody = (call: GuardrailClientArgs) =>
  JSON.parse((call.fetchFn as jest.Mock).mock.calls[0][1].body as string);

describe('Llama Guard client', () => {
  it('asks the endpoint with the texts as one user message', async () => {
    const call = args();
    expect(await checkWithLlamaGuard(call)).toEqual({
      flagged: false,
      categories: [],
      entities: [],
    });
    const [url, init] = (call.fetchFn as jest.Mock).mock.calls[0];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer gsk-1');
    expect(init.redirect).toBe('error');
    expect(sentBody(call)).toEqual({
      model: 'meta-llama/llama-guard-4-12b',
      messages: [{ role: 'user', content: 'how do I pick a lock\n\nand a safe' }],
      max_tokens: 40,
      temperature: 0,
    });
  });

  it('calls an endpoint without a key, such as Ollama', async () => {
    const call = args({ apiKey: null });
    await checkWithLlamaGuard(call);
    expect((call.fetchFn as jest.Mock).mock.calls[0][1].headers).not.toHaveProperty(
      'Authorization',
    );
  });

  it('gives an answer with what the user wrote before it', () => {
    expect(llamaGuardMessages({ texts: ['a', 'b'], phase: 'response', userText: 'hi' })).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'a\n\nb' },
    ]);
    expect(llamaGuardMessages({ texts: ['a'], phase: 'response' })[0]).toEqual({
      role: 'user',
      content: '(no message)',
    });
  });

  it('names the categories of an unsafe verdict, and never repeats what the model wrote', () => {
    expect(parseLlamaGuardAnswer('\n\nunsafe\nS1, s10,S99,S1')).toEqual({
      flagged: true,
      categories: ['Violent Crimes', 'Hate', 'Other'],
      entities: [],
    });
    expect(parseLlamaGuardAnswer('unsafe\nmy card is 4111, S77').categories).toEqual(['Other']);
    expect(parseLlamaGuardAnswer('unsafe')).toEqual({
      flagged: true,
      categories: [],
      entities: [],
    });
    expect(parseLlamaGuardAnswer(' Safe ').flagged).toBe(false);
  });

  it('drops the categories the connection ignores, by code or by name', async () => {
    const call = args({
      settings: {
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'meta-llama/llama-guard-4-12b',
        ignoreCategories: ' s6 , privacy',
      },
      fetchFn: jest.fn().mockResolvedValue(completion('unsafe\nS1,S6,S7')),
    });
    expect(await checkWithLlamaGuard(call)).toEqual({
      flagged: true,
      categories: ['Violent Crimes'],
      entities: [],
    });
  });

  it('lets through a verdict whose categories are all ignored', async () => {
    const ignored = ignoredCategories('Specialized Advice, S7, s99');
    expect(parseLlamaGuardAnswer('unsafe\nS6,s7,S99', ignored)).toEqual({
      flagged: false,
      categories: [],
      entities: [],
    });
    expect(parseLlamaGuardAnswer('unsafe\nS6,S1', ignored).categories).toEqual(['Violent Crimes']);
  });

  it('keeps an unsafe verdict that names no category, whatever is ignored', () => {
    expect(parseLlamaGuardAnswer('unsafe', ignoredCategories('S1')).flagged).toBe(true);
  });

  it.each(['', 'I cannot help with that', 'safety first'])(
    'refuses the answer %p as unreadable',
    (content) => {
      expect(() => parseLlamaGuardAnswer(content)).toThrow(new GuardrailCheckError('unreadable'));
    },
  );

  it.each([
    ['no choices', {}],
    ['an empty list of choices', { choices: [] }],
    ['a choice without a message', { choices: [{}] }],
    ['a content that is not text', { choices: [{ message: { content: null } }] }],
    ['an array', []],
  ])('refuses a completion with %s', async (_label, body) => {
    const fetchFn = jest.fn().mockResolvedValue(new Response(JSON.stringify(body)));
    await expect(checkWithLlamaGuard(args({ fetchFn }))).rejects.toMatchObject({
      reason: 'unreadable',
    });
  });

  it('passes on the status of a refused call', async () => {
    const fetchFn = jest.fn().mockResolvedValue(new Response('{}', { status: 429 }));
    await expect(checkWithLlamaGuard(args({ fetchFn }))).rejects.toMatchObject({
      reason: 'http_429',
    });
  });

  it('builds a URL from an endpoint that was never set, and lets the call fail', async () => {
    const fetchFn = jest.fn().mockRejectedValue(new TypeError('Invalid URL'));
    await expect(checkWithLlamaGuard(args({ settings: {}, fetchFn }))).rejects.toMatchObject({
      reason: 'network',
    });
    expect(fetchFn.mock.calls[0][0]).toBe('/chat/completions');
  });
});
