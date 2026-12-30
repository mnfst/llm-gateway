import { createValueFinder, replaceSpans, type KnownValue } from '../src/workflow-spans';

const found = (text: string, known: KnownValue[]) =>
  createValueFinder(known)(text).map((span) => `${span.tag}:${span.value}`);

describe('workflow value finder', () => {
  it('finds a reported value inside text written without spaces', () => {
    const known: KnownValue[] = [
      { tag: 'PERSON', value: '田中太郎' },
      { tag: 'PERSON', value: 'Ana' },
    ];
    expect(found('昨日田中太郎さんとAnaに会いました。Anaconda', known)).toEqual([
      'PERSON:田中太郎',
      'PERSON:Ana',
    ]);
  });

  it('finds reported values as whole words, whatever the case, longest first', () => {
    const known: KnownValue[] = [
      { tag: 'PERSON', value: 'Ana' },
      { tag: 'PERSON', value: 'Ana Souza' },
      { tag: 'PERSON', value: 'x' },
    ];
    expect(found('ANA SOUZA met Ana, not Anaconda.', known)).toEqual([
      'PERSON:ANA SOUZA',
      'PERSON:Ana',
    ]);
  });

  it('reads a value with regex characters as plain text', () => {
    expect(found('mail a+b@c.io (now)', [{ tag: 'EMAIL', value: 'a+b@c.io' }])).toEqual([
      'EMAIL:a+b@c.io',
    ]);
  });

  it('finds nothing in an empty text or with nothing reported', () => {
    expect(found('', [{ tag: 'EMAIL', value: 'a@b.co' }])).toEqual([]);
    expect(found('a@b.co', [])).toEqual([]);
  });

  it('replaces spans in place', () => {
    const text = 'a@b.co and c@d.io';
    const spans = createValueFinder([
      { tag: 'EMAIL', value: 'a@b.co' },
      { tag: 'EMAIL', value: 'c@d.io' },
    ])(text);
    expect(replaceSpans(text, spans, (span) => `<${span.tag}>`)).toBe('<EMAIL> and <EMAIL>');
    expect(replaceSpans(text, [], () => '')).toBe(text);
  });
});
