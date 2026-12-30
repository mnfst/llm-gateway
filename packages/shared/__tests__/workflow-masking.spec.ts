import {
  createMaskVault,
  createStreamRestorer,
  jsonStringEncoding,
  maskSpans,
  placeholderFor,
  redactSpans,
  redactionLabel,
  restoreText,
} from '../src/workflow-masking';
import { createValueFinder } from '../src/workflow-spans';

/** The addresses a connected guardrail reported, located in a text. */
const detect = createValueFinder(
  ['a@b.co', 'c@d.io', 'e@f.io'].map((value) => ({ tag: 'EMAIL' as const, value })),
);

describe('workflow masking', () => {
  it('gives a value one placeholder, numbered by first appearance', () => {
    const vault = createMaskVault();
    const text = 'a@b.co wrote to c@d.io, then A@B.CO again';
    expect(maskSpans(text, detect(text), vault)).toBe(
      '[EMAIL_1] wrote to [EMAIL_2], then [EMAIL_1] again',
    );
    expect(placeholderFor(vault, 'EMAIL', 'c@d.io')).toBe('[EMAIL_2]');
  });

  it('gives the same placeholders when the same conversation is masked again', () => {
    const turns = ['mail a@b.co', 'and c@d.io'];
    const first = createMaskVault();
    const second = createMaskVault();
    const run = (vault: ReturnType<typeof createMaskVault>, texts: string[]) =>
      texts.map((text) => maskSpans(text, detect(text), vault));
    expect(run(second, [...turns, 'new e@f.io']).slice(0, 2)).toEqual(run(first, turns));
  });

  it('removes for good with a label', () => {
    const text = 'mail a@b.co';
    expect(redactSpans(text, detect(text))).toBe('mail [EMAIL]');
    expect(redactionLabel('IBAN')).toBe('[IBAN]');
  });

  it('restores placeholders and counts them', () => {
    const vault = createMaskVault();
    maskSpans('a@b.co', detect('a@b.co'), vault);
    expect(restoreText('Sent to [EMAIL_1] and [EMAIL_9].', vault)).toEqual({
      text: 'Sent to a@b.co and [EMAIL_9].',
      count: 1,
    });
    expect(restoreText('no placeholder', vault).count).toBe(0);
    expect(restoreText('[EMAIL_1]', createMaskVault()).text).toBe('[EMAIL_1]');
  });

  it('escapes a restored value that lands inside JSON text', () => {
    const vault = createMaskVault();
    placeholderFor(vault, 'PERSON', 'Ana "the boss"\nSouza');
    const restored = restoreText('{"to":"[PERSON_1]"}', vault, jsonStringEncoding).text;
    expect(JSON.parse(restored)).toEqual({ to: 'Ana "the boss"\nSouza' });
  });

  it('restores a placeholder cut across the pieces of a stream', () => {
    const vault = createMaskVault();
    placeholderFor(vault, 'EMAIL', 'a@b.co');
    const restorer = createStreamRestorer(vault);
    const pieces = ['Sent to [', 'EMA', 'IL_', '1', '] today [x] and [EMAIL', '_1]', ' end ['];
    const out = pieces.map((piece) => restorer.push(piece));
    expect(out).toEqual(['Sent to ', '', '', '', 'a@b.co today [x] and ', 'a@b.co', ' end ']);
    expect(restorer.flush()).toBe('[');
    expect(restorer.flush()).toBe('');
    expect(restorer.count()).toBe(2);
  });

  it('sends text on at once when it cannot be a placeholder', () => {
    const restorer = createStreamRestorer(createMaskVault());
    expect(restorer.push('plain [not a placeholder')).toBe('plain [not a placeholder');
    expect(restorer.push('[lowercase')).toBe('[lowercase');
  });
});
