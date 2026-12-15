import { parse } from 'node:querystring';
import express from 'express';
import {
  LABEL_FILTERS_FIELD,
  applyLabelQueryParser,
  parseQueryWithLabelFilters,
} from './label-query-parser';

/** Express 5's default "simple" query parser is node:querystring's parse. */
const defaultParser = (qs: string) => ({ ...parse(qs) });

/** The parsed object without label_filters, as a plain object. */
function withoutLabelFilters(qs: string): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...parseQueryWithLabelFilters(qs) };
  delete rest[LABEL_FILTERS_FIELD];
  return rest;
}

describe('parseQueryWithLabelFilters (S4-M4)', () => {
  it('matches the default parser when no label.* parameter is sent', () => {
    const qs = 'range=7d&agent_name=demo-agent&limit=5';
    expect(parseQueryWithLabelFilters(qs)).toEqual(defaultParser(qs));
    expect(Object.hasOwn(parseQueryWithLabelFilters(qs), LABEL_FILTERS_FIELD)).toBe(false);
  });

  it('moves label.a=1&label.b=2 into label_filters and keeps the rest identical', () => {
    const qs = 'range=7d&label.a=1&label.b=2';
    const parsed = parseQueryWithLabelFilters(qs);
    expect(parsed[LABEL_FILTERS_FIELD]).toEqual({ a: '1', b: '2' });
    expect(withoutLabelFilters(qs)).toEqual({ range: '7d' });
    const defaults: Record<string, unknown> = defaultParser(qs);
    delete defaults['label.a'];
    delete defaults['label.b'];
    expect(withoutLabelFilters(qs)).toEqual(defaults);
  });

  it('keeps a repeated parameter as an array, like the default parser', () => {
    const qs = 'connections=a&connections=b';
    expect(parseQueryWithLabelFilters(qs)).toEqual(defaultParser(qs));
    expect(parseQueryWithLabelFilters(qs)['connections']).toEqual(['a', 'b']);
  });

  it('leaves the provider analytics parameter "label" (no dot) unchanged', () => {
    const qs = 'label=Default&range=24h';
    expect(parseQueryWithLabelFilters(qs)).toEqual(defaultParser(qs));
  });

  it('returns a null-prototype object, like the default parser', () => {
    expect(Object.getPrototypeOf(parseQueryWithLabelFilters('range=7d&label.a=1'))).toBeNull();
    expect(Object.getPrototypeOf(parse('range=7d'))).toBeNull();
  });

  it('percent-decodes names and values like the default parser', () => {
    const parsed = parseQueryWithLabelFilters('label.project=a%2Cb&label.client=Acme%20Corp');
    expect(parsed[LABEL_FILTERS_FIELD]).toEqual({ project: 'a,b', client: 'Acme Corp' });
  });

  it('keeps a repeated label.<name> as an array so validation refuses it', () => {
    const parsed = parseQueryWithLabelFilters('label.project=a&label.project=b');
    expect(parsed[LABEL_FILTERS_FIELD]).toEqual({ project: ['a', 'b'] });
  });

  it('moves an invalid name too, so the validator names the problem', () => {
    const parsed = parseQueryWithLabelFilters('label.Project=a&label.=b');
    expect(parsed[LABEL_FILTERS_FIELD]).toEqual({ Project: 'a', '': 'b' });
  });

  it('never copies a reserved name into an object', () => {
    const parsed = parseQueryWithLabelFilters('label.__proto__=x&label.constructor=y');
    expect(Object.hasOwn(parsed, LABEL_FILTERS_FIELD)).toBe(false);
    expect(parsed['label.__proto__']).toBe('x');
    expect(parsed['label.constructor']).toBe('y');
    expect(({} as Record<string, unknown>)['x']).toBeUndefined();
  });

  it('returns the raw parse when label_filters itself is sent', () => {
    const qs = 'label_filters=x&label.a=1';
    expect(parseQueryWithLabelFilters(qs)).toEqual(defaultParser(qs));
  });

  it('parses an empty query string to an empty object', () => {
    expect(parseQueryWithLabelFilters('')).toEqual({});
  });
});

describe('S4-M4: against the parser Express uses by default', () => {
  // The function Express 5 compiles for its default "query parser" setting.
  const expressDefault = express().get('query parser fn') as (qs: string) => object;

  it('uses the "simple" setting by default', () => {
    expect(express().get('query parser')).toBe('simple');
  });

  it.each([
    ['no label.* parameter', 'range=7d&agent_name=demo-agent', undefined],
    ['label.a=1&label.b=2', 'range=7d&label.a=1&label.b=2', { a: '1', b: '2' }],
    ['connections=a&connections=b', 'connections=a&connections=b', undefined],
    ['label=Default', 'label=Default&auth_type=api_key', undefined],
  ])('%s: identical except for label_filters', (_case, qs, labelFilters) => {
    const ours: Record<string, unknown> = { ...parseQueryWithLabelFilters(qs) };
    const theirs: Record<string, unknown> = { ...expressDefault(qs) };
    expect(ours[LABEL_FILTERS_FIELD]).toEqual(labelFilters);
    delete ours[LABEL_FILTERS_FIELD];
    for (const key of Object.keys(theirs)) if (key.startsWith('label.')) delete theirs[key];
    expect(ours).toEqual(theirs);
  });
});

describe('applyLabelQueryParser', () => {
  it('sets the Express "query parser" setting', () => {
    const set = jest.fn();
    applyLabelQueryParser({ getHttpAdapter: () => ({ getInstance: () => ({ set }) }) });
    expect(set).toHaveBeenCalledWith('query parser', parseQueryWithLabelFilters);
  });
});
