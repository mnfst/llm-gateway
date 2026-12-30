import type { GuardrailClientArgs } from '../guardrail-check.types';
import { ignoredCategories } from '../clients/client-settings';
import {
  checkWithOpenAiModeration,
  parseModerationAnswer,
} from '../clients/openai-moderation.client';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const result = (categories: Record<string, boolean | null>) => ({
  flagged: Object.values(categories).includes(true),
  categories,
  category_scores: {},
});

function args(overrides: Partial<GuardrailClientArgs> = {}): GuardrailClientArgs {
  return {
    settings: { model: 'omni-moderation-latest' },
    apiKey: 'sk-1',
    input: { texts: ['I will hurt you', 'hello'], phase: 'request' },
    signal: new AbortController().signal,
    fetchFn: jest.fn().mockResolvedValue(
      json({
        id: 'modr-1',
        model: 'omni-moderation-latest',
        results: [
          result({ harassment: true, 'harassment/threatening': true, hate: false, illicit: null }),
          result({ harassment: true, violence: false }),
        ],
      }),
    ),
    ...overrides,
  };
}
const sent = (call: GuardrailClientArgs) => (call.fetchFn as jest.Mock).mock.calls[0];

describe('OpenAI Moderation client', () => {
  it('sends every text in one call and names the categories set on any of them', async () => {
    const call = args();
    expect(await checkWithOpenAiModeration(call)).toEqual({
      flagged: true,
      categories: ['harassment', 'harassment/threatening'],
      entities: [],
    });
    expect(call.fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = sent(call);
    expect(url).toBe('https://api.openai.com/v1/moderations');
    expect(init.headers.Authorization).toBe('Bearer sk-1');
    expect(init.redirect).toBe('error');
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'omni-moderation-latest',
      input: ['I will hurt you', 'hello'],
    });
  });

  it('uses the default model when the connection names none', async () => {
    const call = args({ settings: {} });
    await checkWithOpenAiModeration(call);
    expect(JSON.parse(sent(call)[1].body as string).model).toBe('omni-moderation-latest');
  });

  it('drops the ignored categories, whatever their case', async () => {
    const call = args({ settings: { ignoreCategories: ' Harassment ' } });
    expect(await checkWithOpenAiModeration(call)).toEqual({
      flagged: true,
      categories: ['harassment/threatening'],
      entities: [],
    });
  });

  it('lets through a text flagged only for ignored categories', async () => {
    const call = args({ settings: { ignoreCategories: 'harassment, HARASSMENT/threatening' } });
    expect(await checkWithOpenAiModeration(call)).toEqual({
      flagged: false,
      categories: [],
      entities: [],
    });
  });

  it('reads a clean answer', () => {
    expect(parseModerationAnswer({ results: [result({ hate: false, sexual: null })] })).toEqual({
      flagged: false,
      categories: [],
      entities: [],
    });
    const ignored = ignoredCategories('hate');
    expect(parseModerationAnswer({ results: [result({ hate: true })] }, ignored).flagged).toBe(
      false,
    );
  });

  it.each([
    [null],
    [[]],
    [{}],
    [{ results: 'none' }],
    [{ results: [] }],
    [{ results: ['flagged'] }],
    [{ results: [{ flagged: true }] }],
    [{ results: [{ categories: ['hate'] }] }],
  ])('refuses %p as unreadable', (answer) => {
    expect(() => parseModerationAnswer(answer)).toThrow('unreadable');
  });

  it('refuses an answer that skipped a text, rather than letting that text through', async () => {
    const one = json({ results: [result({ hate: false })] });
    const call = args({ fetchFn: jest.fn().mockResolvedValue(one) });
    await expect(checkWithOpenAiModeration(call)).rejects.toMatchObject({ reason: 'unreadable' });
    const answer = { results: [result({ hate: false }), result({ hate: false })] };
    expect(() => parseModerationAnswer(answer, new Set(), 3)).toThrow('unreadable');
    expect(parseModerationAnswer(answer, new Set(), 2).flagged).toBe(false);
  });

  it('passes on the status of a refused call', async () => {
    const fetchFn = jest.fn().mockResolvedValue(json({ error: { message: 'bad key' } }, 401));
    await expect(checkWithOpenAiModeration(args({ fetchFn }))).rejects.toMatchObject({
      reason: 'http_401',
    });
  });
});
