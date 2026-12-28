import {
  DETECTION_MAX_VALUES,
  buildDetectionRequest,
  readDetectionResponse,
} from '../workflow-ai-detection';

const answer = (content: unknown) => ({ choices: [{ message: { content } }] });
const values = (...entries: unknown[]) => answer(JSON.stringify({ values: entries }));
const person = (text: unknown) => ({ kind: 'person', text });

describe('buildDetectionRequest', () => {
  it('asks only for the chosen kinds and wraps the document', () => {
    const request = buildDetectionRequest('m', ['person', 'address'], 'Hi Jane');
    const [system, user] = request.messages as { role: string; content: string }[];
    expect(request).toMatchObject({ model: 'm', temperature: 0, stream: false });
    expect(system.content).toContain('- "person"');
    expect(system.content).toContain('- "address"');
    expect(system.content).not.toContain('- "organization"');
    expect(user).toEqual({ role: 'user', content: '<document>\nHi Jane\n</document>' });
  });
});

describe('readDetectionResponse', () => {
  const kinds = ['person', 'organization', 'address'] as const;

  it('tags each kind of value', () => {
    const json = values(
      person(' Jane Doe '),
      { kind: 'organization', text: 'Acme' },
      { kind: 'address', text: '1 Main St' },
    );
    expect(readDetectionResponse(json, kinds, 'Jane Doe, Acme, 1 Main St')).toEqual([
      { tag: 'PERSON', value: 'Jane Doe' },
      { tag: 'ORG', value: 'Acme' },
      { tag: 'ADDRESS', value: '1 Main St' },
    ]);
  });

  it('reads JSON inside a code fence and a sentence', () => {
    const content = 'Here:\n```json\n{"values":[{"kind":"person","text":"Jane"}]}\n```\nDone.';
    expect(readDetectionResponse(answer(content), kinds, 'jane')).toEqual([
      { tag: 'PERSON', value: 'jane' },
    ]);
  });

  it('drops made-up, repeated, too short, too long and malformed values', () => {
    const long = 'a'.repeat(161);
    const json = values(
      person('Jane'),
      person('JANE'),
      person('Bob'),
      person('J'),
      person(long),
      person(3),
      null,
      { kind: 'color', text: 'Jane' },
    );
    expect(readDetectionResponse(json, kinds, `Jane ${long}`)).toEqual([
      { tag: 'PERSON', value: 'Jane' },
    ]);
  });

  it('drops a kind that was not asked for', () => {
    const json = values({ kind: 'organization', text: 'Acme' });
    expect(readDetectionResponse(json, ['person'], 'Acme')).toEqual([]);
  });

  it('reads a limited number of values', () => {
    const names = Array.from({ length: DETECTION_MAX_VALUES + 5 }, (_, i) => `name${i}`);
    const found = readDetectionResponse(values(...names.map(person)), kinds, names.join(' '));
    expect(found).toHaveLength(DETECTION_MAX_VALUES);
  });

  it.each([
    [null],
    [{ choices: [] }],
    [answer(null)],
    [answer('none')],
    [answer('{not json}')],
    [answer('{"values":"none"}')],
  ])('throws "unreadable" on %j', (json) => {
    expect(() => readDetectionResponse(json, kinds, 'x')).toThrow('unreadable');
  });

  it('returns each spacing the document really has', () => {
    const document = 'Jane\nDoe, then jane doe and JANE DOE';
    expect(readDetectionResponse(values(person('Jane  Doe')), kinds, document)).toEqual([
      { tag: 'PERSON', value: 'Jane\nDoe' },
      { tag: 'PERSON', value: 'jane doe' },
    ]);
  });

  it('reads the special characters of a value as they are', () => {
    const json = values({ kind: 'organization', text: 'A.C (x)' });
    expect(readDetectionResponse(json, kinds, 'A.C (x)')).toHaveLength(1);
    expect(readDetectionResponse(json, kinds, 'ABC (x)')).toEqual([]);
  });
});
