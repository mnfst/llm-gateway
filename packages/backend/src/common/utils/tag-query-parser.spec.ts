import { parse } from 'node:querystring';
import express from 'express';
import { validateTagFilters } from 'manifest-shared';
import {
  TAG_FILTERS_FIELD,
  applyTagQueryParser,
  parseQueryWithTagFilters,
} from './tag-query-parser';

/** Express 5's default "simple" query parser is node:querystring's parse. */
const defaultParser = (qs: string) => ({ ...parse(qs) });

/** The parsed object without tag_filters, as a plain object. */
function withoutTagFilters(qs: string): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...parseQueryWithTagFilters(qs) };
  delete rest[TAG_FILTERS_FIELD];
  return rest;
}

describe('parseQueryWithTagFilters (S4-M4)', () => {
  it('matches the default parser when no tag.* parameter is sent', () => {
    const qs = 'range=7d&agent_name=demo-agent&limit=5';
    expect(parseQueryWithTagFilters(qs)).toEqual(defaultParser(qs));
    expect(Object.hasOwn(parseQueryWithTagFilters(qs), TAG_FILTERS_FIELD)).toBe(false);
  });

  it('moves tag.a=1&tag.b=2 into tag_filters and keeps the rest identical', () => {
    const qs = 'range=7d&tag.a=1&tag.b=2';
    const parsed = parseQueryWithTagFilters(qs);
    expect(parsed[TAG_FILTERS_FIELD]).toEqual({ a: '1', b: '2' });
    expect(withoutTagFilters(qs)).toEqual({ range: '7d' });
    const defaults: Record<string, unknown> = defaultParser(qs);
    delete defaults['tag.a'];
    delete defaults['tag.b'];
    expect(withoutTagFilters(qs)).toEqual(defaults);
  });

  it('keeps a repeated parameter as an array, like the default parser', () => {
    const qs = 'connections=a&connections=b';
    expect(parseQueryWithTagFilters(qs)).toEqual(defaultParser(qs));
    expect(parseQueryWithTagFilters(qs)['connections']).toEqual(['a', 'b']);
  });

  it('leaves the provider analytics parameter "label" (no dot) unchanged', () => {
    const qs = 'label=Default&range=24h';
    expect(parseQueryWithTagFilters(qs)).toEqual(defaultParser(qs));
  });

  it('returns a null-prototype object, like the default parser', () => {
    expect(Object.getPrototypeOf(parseQueryWithTagFilters('range=7d&tag.a=1'))).toBeNull();
    expect(Object.getPrototypeOf(parse('range=7d'))).toBeNull();
  });

  it('percent-decodes names and values like the default parser', () => {
    const parsed = parseQueryWithTagFilters('tag.project=a%2Cb&tag.client=Acme%20Corp');
    expect(parsed[TAG_FILTERS_FIELD]).toEqual({ project: 'a,b', client: 'Acme Corp' });
  });

  it('keeps a repeated tag.<name> as an array so validation refuses it', () => {
    const parsed = parseQueryWithTagFilters('tag.project=a&tag.project=b');
    expect(parsed[TAG_FILTERS_FIELD]).toEqual({ project: ['a', 'b'] });
  });

  it('moves an invalid name too, so the validator names the problem', () => {
    const parsed = parseQueryWithTagFilters('tag.Project=a&tag.=b');
    expect(parsed[TAG_FILTERS_FIELD]).toEqual({ Project: 'a', '': 'b' });
  });

  it('never copies a reserved name into an object', () => {
    const parsed = parseQueryWithTagFilters('tag.__proto__=x&tag.constructor=y');
    expect(Object.hasOwn(parsed, TAG_FILTERS_FIELD)).toBe(false);
    expect(parsed['tag.__proto__']).toBe('x');
    expect(parsed['tag.constructor']).toBe('y');
    expect(({} as Record<string, unknown>)['x']).toBeUndefined();
  });

  it('trims every moved value, as stored tag values are', () => {
    const parsed = parseQueryWithTagFilters(
      'tag.project=%20website%20&tag.team=a%20&tag.team=%20b',
    );
    expect(parsed[TAG_FILTERS_FIELD]).toEqual({ project: 'website', team: ['a', 'b'] });
  });

  it('keeps a value with an edge control character as sent, so the validator refuses it', () => {
    const parsed = parseQueryWithTagFilters('tag.project=%09website&tag.team=a&tag.team=b%0A');
    expect(parsed[TAG_FILTERS_FIELD]).toEqual({ project: '\twebsite', team: ['a', 'b\n'] });
    expect(validateTagFilters(parsed[TAG_FILTERS_FIELD])).toBe(
      'The value of "project" contains a control character.',
    );
  });

  it('moves platform=<id>, repeated or not, under the platform filter key', () => {
    expect(parseQueryWithTagFilters('platform=openclaw&range=7d')).toEqual({
      range: '7d',
      [TAG_FILTERS_FIELD]: { '@platform': 'openclaw' },
    });
    const parsed = parseQueryWithTagFilters('platform=openclaw&platform=hermes&tag.team=a');
    expect(parsed[TAG_FILTERS_FIELD]).toEqual({
      '@platform': ['openclaw', 'hermes'],
      team: 'a',
    });
    expect(Object.hasOwn(parsed, 'platform')).toBe(false);
  });

  it('returns the raw parse when tag_filters itself is sent', () => {
    const qs = 'tag_filters=x&tag.a=1';
    expect(parseQueryWithTagFilters(qs)).toEqual(defaultParser(qs));
  });

  it('parses an empty query string to an empty object', () => {
    expect(parseQueryWithTagFilters('')).toEqual({});
  });
});

describe('S4-M4: against the parser Express uses by default', () => {
  // The function Express 5 compiles for its default "query parser" setting.
  const expressDefault = express().get('query parser fn') as (qs: string) => object;

  it('uses the "simple" setting by default', () => {
    expect(express().get('query parser')).toBe('simple');
  });

  it.each([
    ['no tag.* parameter', 'range=7d&agent_name=demo-agent', undefined],
    ['tag.a=1&tag.b=2', 'range=7d&tag.a=1&tag.b=2', { a: '1', b: '2' }],
    ['connections=a&connections=b', 'connections=a&connections=b', undefined],
    ['label=Default', 'label=Default&auth_type=api_key', undefined],
  ])('%s: identical except for tag_filters', (_case, qs, tagFilters) => {
    const ours: Record<string, unknown> = { ...parseQueryWithTagFilters(qs) };
    const theirs: Record<string, unknown> = { ...expressDefault(qs) };
    expect(ours[TAG_FILTERS_FIELD]).toEqual(tagFilters);
    delete ours[TAG_FILTERS_FIELD];
    for (const key of Object.keys(theirs)) if (key.startsWith('tag.')) delete theirs[key];
    expect(ours).toEqual(theirs);
  });
});

describe('applyTagQueryParser', () => {
  it('sets the Express "query parser" setting', () => {
    const set = jest.fn();
    applyTagQueryParser({ getHttpAdapter: () => ({ getInstance: () => ({ set }) }) });
    expect(set).toHaveBeenCalledWith('query parser', parseQueryWithTagFilters);
  });
});
