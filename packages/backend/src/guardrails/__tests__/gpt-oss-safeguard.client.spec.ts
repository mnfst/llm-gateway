import type { GuardrailClientArgs } from '../guardrail-check.types';
import {
  checkWithGptOssSafeguard,
  firstJsonObject,
  parseSafeguardAnswer,
  safeguardMessages,
} from '../clients/gpt-oss-safeguard.client';

const completion = (content: unknown) =>
  new Response(
    JSON.stringify({ choices: [{ message: { content, reasoning: '{"violation": 1}' } }] }),
  );

function args(overrides: Partial<GuardrailClientArgs> = {}): GuardrailClientArgs {
  return {
    settings: {
      baseUrl: 'https://api.groq.com/openai/v1',
      model: 'openai/gpt-oss-safeguard-20b',
      policy: ' No legal advice. ',
    },
    apiKey: 'gsk-1',
    input: { texts: ['can I sue my landlord?'], phase: 'request' },
    signal: new AbortController().signal,
    fetchFn: jest.fn().mockResolvedValue(completion('{"violation": 1, "rule": "legal advice"}')),
    ...overrides,
  };
}

describe('gpt-oss-safeguard client', () => {
  it('sends the policy as the system prompt and reads the verdict', async () => {
    const call = args();
    // The model words the rule itself, and may quote the text: a fixed label is kept instead.
    expect(await checkWithGptOssSafeguard(call)).toEqual({
      flagged: true,
      categories: ['Policy violation'],
      entities: [],
    });
    const [url, init] = (call.fetchFn as jest.Mock).mock.calls[0];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer gsk-1');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      model: 'openai/gpt-oss-safeguard-20b',
      max_tokens: 800,
      temperature: 0,
    });
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content.startsWith('No legal advice.\n\n')).toBe(true);
    expect(body.messages[0].content).toContain('{"violation": 0 or 1, "rule":');
    expect(body.messages[1]).toEqual({ role: 'user', content: 'can I sue my landlord?' });
  });

  it('shows an answer with the message it answers', () => {
    const [, user] = safeguardMessages('p', {
      texts: ['yes', 'sue them'],
      phase: 'response',
      userText: 'can I sue?',
    });
    expect(user.content).toBe('User: can I sue?\n\nAssistant answer to check: yes\n\nsue them');
    expect(safeguardMessages('p', { texts: ['yes'], phase: 'response' })[1].content).toBe(
      'User: (no message)\n\nAssistant answer to check: yes',
    );
  });

  it('works without a stored policy', async () => {
    const call = args({ settings: { baseUrl: 'https://x.test', model: 'm' } });
    await checkWithGptOssSafeguard(call);
    const body = JSON.parse((call.fetchFn as jest.Mock).mock.calls[0][1].body as string);
    expect(body.messages[0].content.startsWith('\n\nDecide')).toBe(true);
  });

  it('reads the verdict, with or without a rule', () => {
    expect(parseSafeguardAnswer('{"violation": 0, "rule": ""}')).toEqual({
      flagged: false,
      categories: [],
      entities: [],
    });
    expect(parseSafeguardAnswer('{"violation": true, "rule": "  "}')).toEqual({
      flagged: true,
      categories: ['Policy violation'],
      entities: [],
    });
    const quoting = parseSafeguardAnswer('{"violation": 1, "rule": "card 4111 1111 was shared"}');
    expect(JSON.stringify(quoting)).not.toContain('4111');
    expect(parseSafeguardAnswer('```json\n{"violation": 1}\n```').flagged).toBe(true);
  });

  it.each(['', 'no json here', '{"violation": 2}', '{"violation": "1"}', '{"rule": "x"}'])(
    'refuses the answer %p as unreadable',
    (content) => {
      expect(() => parseSafeguardAnswer(content)).toThrow('unreadable');
    },
  );

  it('ignores the reasoning of the model: an empty content is unreadable', async () => {
    const fetchFn = jest.fn().mockResolvedValue(completion(''));
    await expect(checkWithGptOssSafeguard(args({ fetchFn }))).rejects.toMatchObject({
      reason: 'unreadable',
    });
  });

  it('finds the first JSON object of a text', () => {
    expect(firstJsonObject('Verdict: {"a": {"b": "}"}, "c": "\\"{"} then {"d": 1}')).toEqual({
      a: { b: '}' },
      c: '"{',
    });
    expect(firstJsonObject('{not json} but {"ok": 1}')).toEqual({ ok: 1 });
    expect(firstJsonObject('{"never": "closed"')).toBeNull();
    expect(firstJsonObject('nothing')).toBeNull();
  });

  it('reads the start of a long answer only', () => {
    const verdict = '{"violation": 1}';
    const padding = 'x'.repeat(8_000 - verdict.length);
    expect(firstJsonObject(`${padding}${verdict}`)).toEqual({ violation: 1 });
    expect(firstJsonObject(`x${padding}${verdict}`)).toBeNull();
    expect(() => parseSafeguardAnswer(`x${padding}${verdict}`)).toThrow('unreadable');
  });

  it('tries the first 40 opening braces of an answer, and stops there', () => {
    const verdict = '{"violation": 0}';
    expect(firstJsonObject(`${'{'.repeat(39)}${verdict}`)).toEqual({ violation: 0 });
    expect(firstJsonObject(`${'{'.repeat(40)}${verdict}`)).toBeNull();
    const started = Date.now();
    expect(firstJsonObject('{'.repeat(1_000_000))).toBeNull();
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
