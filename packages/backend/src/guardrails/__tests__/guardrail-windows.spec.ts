import type { GuardrailCheckResult, GuardrailEntity } from 'manifest-shared';
import { GUARDRAIL_CLIENTS } from '../clients';
import type { GuardrailCheckInput } from '../guardrail-check.types';
import {
  CHECK_LIMITS,
  CHECK_MAX_CHARS,
  CHECK_MAX_ENTITIES,
  TEXT_SEPARATOR,
  callDigest,
  isClean,
  joinedTexts,
  mergeResults,
  planCalls,
  type CheckLimits,
} from '../guardrail-windows';

const request = (texts: string[], roles?: GuardrailCheckInput['roles']): GuardrailCheckInput => ({
  texts,
  roles,
  phase: 'request',
});
/** Small limits: windows of 10 characters that overlap by 2. */
const SMALL: CheckLimits = { textChars: 10, callTexts: 2, callChars: 20, parallel: 1 };
const textsOf = (calls: Array<Array<{ text: string }>>) =>
  calls.map((call) => call.map((piece) => piece.text));

describe('CHECK_LIMITS', () => {
  it('has limits for every guardrail, and a call always holds one whole window', () => {
    expect(Object.keys(CHECK_LIMITS).sort()).toEqual(Object.keys(GUARDRAIL_CLIENTS).sort());
    for (const limits of Object.values(CHECK_LIMITS)) {
      expect(limits.textChars).toBeGreaterThan(0);
      expect(limits.callChars).toBeGreaterThanOrEqual(limits.textChars);
      expect(limits.callTexts).toBeGreaterThanOrEqual(1);
      expect(limits.parallel).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('joinedTexts', () => {
  it('reads the texts of a request as the user, and those of an answer as the model', () => {
    expect(joinedTexts(request(['hello']))).toEqual([{ role: 'user', text: 'hello' }]);
    expect(joinedTexts({ texts: ['sure'], phase: 'response' })).toEqual([
      { role: 'assistant', text: 'sure' },
    ]);
  });

  it('joins the texts one author wrote in a row, and keeps the order of the authors', () => {
    const input = request(
      ['be kind', 'my card is 4111', '1111 1111 1111', 'found it', 'thanks'],
      ['system', 'user', 'user', 'tool', 'user'],
    );
    expect(joinedTexts(input)).toEqual([
      { role: 'system', text: 'be kind' },
      { role: 'user', text: `my card is 4111${TEXT_SEPARATOR}1111 1111 1111` },
      { role: 'tool', text: 'found it' },
      { role: 'user', text: 'thanks' },
    ]);
  });

  it('leaves out what is not a text to read, without shifting the authors', () => {
    const texts = ['', 'one', '   ', 7 as unknown as string, 'two'];
    expect(joinedTexts(request(texts, ['tool', 'user', 'tool', 'tool', 'assistant']))).toEqual([
      { role: 'user', text: 'one' },
      { role: 'assistant', text: 'two' },
    ]);
    expect(joinedTexts(request([]))).toEqual([]);
  });

  it('uses the default author for a text the roles do not cover', () => {
    expect(joinedTexts(request(['a', 'b'], ['system']))).toEqual([
      { role: 'system', text: 'a' },
      { role: 'user', text: 'b' },
    ]);
  });

  it('refuses more text than one check reads, and reads exactly that much', () => {
    const half = 'x'.repeat(CHECK_MAX_CHARS / 2);
    expect(joinedTexts(request([half, half]))).toHaveLength(1);
    expect(() => joinedTexts(request([half, half, 'y']))).toThrow('too_long');
  });
});

describe('planCalls', () => {
  it('sends a short text whole, in one call', () => {
    expect(planCalls(request(['hello']), SMALL)).toEqual([[{ role: 'user', text: 'hello' }]]);
    expect(planCalls(request([' ', '']), SMALL)).toEqual([]);
  });

  it('reads a long text to its end, in windows that overlap', () => {
    const calls = planCalls(request(['abcdefghijklmnopqrstuvwxyz']), SMALL);
    expect(textsOf(calls)).toEqual([['abcdefghij', 'ijklmnopqr'], ['qrstuvwxyz']]);
  });

  it('keeps whole in one window what is written across a cut', () => {
    const secret = '4111-1111';
    const text = `${'a'.repeat(19_995)}${secret}${'b'.repeat(500)}`;
    const windows = planCalls(request([text]), CHECK_LIMITS.presidio).flat();
    expect(windows.length).toBeGreaterThan(1);
    expect(windows[0].text).not.toContain(secret);
    expect(windows.some((window) => window.text.includes(secret))).toBe(true);
  });

  it('starts another call when one holds its number of texts', () => {
    const calls = planCalls(
      request(['one', 'two', 'three'], ['user', 'tool', 'user']),
      CHECK_LIMITS.presidio,
    );
    expect(textsOf(calls)).toEqual([['one'], ['two'], ['three']]);
  });

  it('starts another call when one holds its number of characters', () => {
    const limits: CheckLimits = { textChars: 10, callTexts: 5, callChars: 12, parallel: 1 };
    const calls = planCalls(request(['aaaaaaa', 'bbbbbb', 'cc'], ['user', 'tool', 'user']), limits);
    expect(textsOf(calls)).toEqual([['aaaaaaa'], ['bbbbbb', 'cc']]);
    expect(calls[1].map((piece) => piece.role)).toEqual(['tool', 'user']);
  });

  it('costs a request of thousands of small texts no more calls than its size', () => {
    const texts = Array.from({ length: 5_000 }, () => 'ok');
    expect(planCalls(request(texts), CHECK_LIMITS.lakera_guard)).toHaveLength(1);
  });
});

describe('callDigest', () => {
  const call = [{ role: 'user' as const, text: 'my card is 4111' }];

  it('names a call by its connection, its context and what it sends, without holding a text', () => {
    const digest = callDigest('g1:1:request', '', call);
    expect(digest).toBe(callDigest('g1:1:request', '', [...call]));
    expect(digest).toHaveLength(44);
    expect(digest).not.toContain('4111');
  });

  it.each([
    ['another connection or save', callDigest('g1:2:request', '', call)],
    ['another context', callDigest('g1:1:request', 'what the user asked', call)],
    ['another text', callDigest('g1:1:request', '', [{ role: 'user', text: 'hello' }])],
    ['another author', callDigest('g1:1:request', '', [{ role: 'tool', text: call[0].text }])],
    [
      'the same characters cut elsewhere',
      callDigest('g1:1:request', '', [
        { role: 'user', text: 'my card' },
        { role: 'user', text: ' is 4111' },
      ]),
    ],
  ])('changes with %s', (_label, other) => {
    expect(other).not.toBe(callDigest('g1:1:request', '', call));
  });
});

describe('mergeResults', () => {
  const result = (overrides: Partial<GuardrailCheckResult>): GuardrailCheckResult => ({
    flagged: false,
    categories: [],
    entities: [],
    ...overrides,
  });

  it('flags when one call flagged, and names each category and value once', () => {
    const ada: GuardrailEntity = { type: 'PERSON', value: 'Ada' };
    const merged = mergeResults([
      result({}),
      result({ flagged: true, categories: ['PERSON'], entities: [ada] }),
      result({
        flagged: true,
        categories: ['PERSON', 'EMAIL'],
        entities: [{ ...ada }, { type: 'EMAIL', value: 'Ada' }],
      }),
    ]);
    expect(merged).toEqual({
      flagged: true,
      categories: ['PERSON', 'EMAIL'],
      entities: [ada, { type: 'EMAIL', value: 'Ada' }],
    });
    expect(mergeResults([result({}), result({})])).toEqual(result({}));
    expect(mergeResults([])).toEqual(result({}));
  });

  it('answers a bounded number of values', () => {
    const entities = Array.from({ length: CHECK_MAX_ENTITIES + 10 }, (_, index) => ({
      type: 'ID',
      value: String(index),
    }));
    const merged = mergeResults([result({ flagged: true, entities })]);
    expect(merged.entities).toHaveLength(CHECK_MAX_ENTITIES);
    expect(merged.entities[0]).toEqual({ type: 'ID', value: '0' });
  });
});

describe('isClean', () => {
  it('is a verdict that found nothing at all', () => {
    expect(isClean({ flagged: false, categories: [], entities: [] })).toBe(true);
    expect(isClean({ flagged: true, categories: [], entities: [] })).toBe(false);
    expect(isClean({ flagged: false, categories: ['HATE'], entities: [] })).toBe(false);
    const entities = [{ type: 'PERSON', value: 'Ada' }];
    expect(isClean({ flagged: false, categories: [], entities })).toBe(false);
  });
});
