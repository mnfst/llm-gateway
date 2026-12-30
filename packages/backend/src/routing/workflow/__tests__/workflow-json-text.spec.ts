import {
  cloneJson,
  isObject,
  visitDeep,
  visitField,
  visitJsonField,
  type Json,
} from '../workflow-json-text';

const upper = (text: string) => text.toUpperCase();
const seenBy = (walk: (visit: (text: string) => string) => void): string[] => {
  const seen: string[] = [];
  walk((text) => (seen.push(text), text));
  return seen;
};

describe('isObject', () => {
  it.each([[{}], [{ a: 1 }]])('says %j is an object', (value) => {
    expect(isObject(value)).toBe(true);
  });

  it.each([[null], [undefined], ['a'], [1], [[]], [[{}]]])('says %j is not', (value) => {
    expect(isObject(value)).toBe(false);
  });
});

describe('visitField', () => {
  it('rewrites a text, and leaves an empty one or another type alone', () => {
    const holder: Json = { a: 'x', b: '', c: 3, d: null };
    for (const key of ['a', 'b', 'c', 'd', 'none']) visitField(holder, key, upper);
    expect(holder).toEqual({ a: 'X', b: '', c: 3, d: null });
  });
});

describe('visitDeep', () => {
  it('visits every string, number and key, at any depth', () => {
    const holder: Json = { input: { a: 'x', n: 1, list: ['y', '', true, null, { b: 2.5 }] } };
    expect(seenBy((visit) => visitDeep(holder, 'input', visit))).toEqual([
      'x',
      '1',
      'y',
      '2.5',
      'b',
      'a',
      'n',
      'list',
    ]);
    expect(holder).toEqual({ input: { a: 'x', n: 1, list: ['y', '', true, null, { b: 2.5 }] } });
  });

  it('turns a number it changes into a string, and keeps the others as numbers', () => {
    const holder: Json = { input: { card: 4111111111111111, n: 2 } };
    visitDeep(holder, 'input', (text) => (text === '4111111111111111' ? '[CARD_1]' : text));
    expect(holder).toEqual({ input: { card: '[CARD_1]', n: 2 } });
  });

  // Good test: a caller can write anything in a key, so a key is masked like a value, and the
  // order of the fields does not change.
  it('renames the keys the visitor changes, in the order they had', () => {
    const holder: Json = {
      input: { first: 1, 'jane@acme.com': 'jane', last: { 'jane@acme.com': 2 } },
    };
    visitDeep(holder, 'input', (text) => text.replace('jane@acme.com', '[EMAIL_1]'));
    expect(holder).toEqual({ input: { first: 1, '[EMAIL_1]': 'jane', last: { '[EMAIL_1]': 2 } } });
    expect(Object.keys(holder.input as Json)).toEqual(['first', '[EMAIL_1]', 'last']);
  });

  it('visits a string or a list held in a list, and nothing in a missing field', () => {
    const list: unknown[] = ['a', ['b']];
    visitDeep(list, 0, upper);
    visitDeep(list, 1, upper);
    expect(list).toEqual(['A', ['B']]);
    expect(seenBy((visit) => visitDeep({}, 'none', visit))).toEqual([]);
  });
});

describe('visitJsonField', () => {
  it('visits strings, keys and numbers as the values they are, without their escapes', () => {
    const holder: Json = {
      json: '{"k\\"ey" : ["a", {"b":"c:\\"d\\""}], "e":"", "n":-1.5e3, "t":true, "z":null}',
    };
    expect(seenBy((visit) => visitJsonField(holder, 'json', visit))).toEqual([
      'k"ey',
      'a',
      'b',
      'c:"d"',
      'e',
      'n',
      '-1.5e3',
      't',
      'z',
    ]);
  });

  it('writes again only what the visitor changed, keys with their colon', () => {
    const json = '{ "to" : "a@b.co", "id": 12345678901234567890, "a@b.co":1.0, "u": "\\u00e9" }';
    const holder: Json = { json };
    visitJsonField(holder, 'json', (text) => text.replace('a@b.co', '[EMAIL_1]'));
    expect(holder.json).toBe(
      '{ "to" : "[EMAIL_1]", "id": 12345678901234567890, "[EMAIL_1]":1.0, "u": "\\u00e9" }',
    );
  });

  it('turns a number it changes into a string', () => {
    const holder: Json = { json: '{"card":4111111111111111}' };
    visitJsonField(holder, 'json', () => '[CARD_1]');
    expect(holder.json).toBe('{"[CARD_1]":"[CARD_1]"}');
  });

  it('visits text that is not valid JSON as it is', () => {
    const holder: Json = { json: '{"to":"a@b.co"' };
    visitJsonField(holder, 'json', (text) => text.replace('a@b.co', '[EMAIL_1]'));
    expect(holder.json).toBe('{"to":"[EMAIL_1]"');
  });

  it.each([[''], [3], [null], [{ a: 'b' }], [undefined]])('leaves %j alone', (json) => {
    const holder: Json = { json };
    expect(seenBy((visit) => visitJsonField(holder, 'json', visit))).toEqual([]);
    expect(holder).toEqual({ json });
  });
});

describe('cloneJson', () => {
  it('copies objects and lists at any depth, so that a change stays in the copy', () => {
    const original = { a: [{ b: 'x' }, 'y', 1, null], c: { d: true } };
    const copy = cloneJson(original);
    expect(copy).toEqual(original);
    expect(copy).not.toBe(original);
    expect(copy.a).not.toBe(original.a);
    expect(copy.a[0]).not.toBe(original.a[0]);
    expect(copy.c).not.toBe(original.c);
    (copy.a[0] as Json).b = 'changed';
    expect(original.a[0]).toEqual({ b: 'x' });
  });

  it('hands back what is not an object or a list', () => {
    expect(cloneJson('text')).toBe('text');
    expect(cloneJson(3)).toBe(3);
    expect(cloneJson(null)).toBeNull();
    expect(cloneJson(undefined)).toBeUndefined();
  });
});
