import {
  ANALYTICS_GROUP_BY_PATTERN,
  LABEL_FILTER_PARAM_PREFIX,
  LABEL_NAME_PATTERN,
  LABEL_VALUE_MAX_LENGTH,
  LABELS_HEADER,
  RESERVED_LABEL_NAMES,
  MAX_LABELS_PER_HEADER,
  MAX_LABELS_PER_KEY,
  MAX_LABEL_FILTERS,
  NO_LABEL_SERIES_KEY,
  SUGGESTED_LABEL_NAMES,
  checkAllowedLabels,
  findKeyLabelOutsideAllowed,
  formatLabel,
  mergeLabels,
  ownLabelValue,
  parseLabelsHeader,
  trimAllowedLabelValues,
  trimLabelValues,
  validateAllowedLabels,
  validateLabelFilters,
  validateLabelName,
  validateLabelValue,
  validateLabels,
} from '../src/labels';
import * as shared from '../src';

function pairs(count: number): string {
  return Array.from({ length: count }, (_, i) => `n${i}=v${i}`).join(',');
}

describe('label constants', () => {
  it('match the plan', () => {
    expect(LABEL_NAME_PATTERN.source).toBe('^[a-z0-9][a-z0-9_-]{0,39}$');
    expect(LABEL_VALUE_MAX_LENGTH).toBe(100);
    expect(MAX_LABELS_PER_KEY).toBe(10);
    expect(MAX_LABELS_PER_HEADER).toBe(10);
    expect(SUGGESTED_LABEL_NAMES).toEqual(['tool', 'user', 'project', 'client', 'team']);
    expect(LABELS_HEADER).toBe('x-manifest-labels');
  });

  it('are exported from the package index', () => {
    expect(shared.parseLabelsHeader).toBe(parseLabelsHeader);
    expect(shared.formatLabel).toBe(formatLabel);
    expect(shared.MAX_LABELS_PER_KEY).toBe(10);
    expect(shared.ownLabelValue).toBe(ownLabelValue);
    expect(shared.MAX_LISTED_LABEL_VALUES).toBe(100);
  });
});

describe('reserved label names (LEAD-D9)', () => {
  it.each(['constructor', 'prototype', '__proto__'])('refuses %s everywhere', (name) => {
    expect(RESERVED_LABEL_NAMES).toContain(name);
    expect(shared.RESERVED_LABEL_NAMES).toBe(RESERVED_LABEL_NAMES);
    expect(validateLabelName(name)).toBe(`The label name "${name}" is reserved.`);
    expect(validateLabels({ [name]: 'x' })).toBe(`The label name "${name}" is reserved.`);
    expect(validateAllowedLabels({ [name]: ['x'] })).toBe(`The label name "${name}" is reserved.`);
    expect(parseLabelsHeader(`team=a,${name}=x`)).toEqual({
      error: `the label name "${name}" is reserved`,
    });
  });

  it('accepts names that only contain a reserved word', () => {
    expect(validateLabelName('constructors')).toBeNull();
    expect(validateLabelName('my-prototype')).toBeNull();
  });
});

describe('validateLabelName', () => {
  it.each(['project', 'a', '0', 'client_id', 'team-1', 'a'.repeat(40)])('accepts %s', (name) => {
    expect(validateLabelName(name)).toBeNull();
  });

  it.each([
    [42, 'A label name must be a string.'],
    ['', 'A label name is empty.'],
    ['my project', 'The label name "my project" contains a space.'],
    ['Project', 'The label name "Project" has uppercase letters, use lowercase.'],
    ['a'.repeat(41), `The label name "${'a'.repeat(41)}" is longer than 40 characters.`],
    ['-lead', 'The label name "-lead" can only use lowercase letters'],
    ['a.b', 'The label name "a.b" can only use lowercase letters'],
  ])('refuses %p', (name, message) => {
    expect(validateLabelName(name)).toContain(message);
  });
});

describe('validateLabelValue', () => {
  it.each(['weflayr', 'Acme Corp', 'x'.repeat(100), '  padded  '])('accepts %p', (value) => {
    expect(validateLabelValue(value)).toBeNull();
  });

  it.each([
    [7, 'The label value must be a string.'],
    ['', 'The label value is empty.'],
    ['   ', 'The label value is empty.'],
    ['x'.repeat(101), 'The label value is longer than 100 characters.'],
    ['a,b', 'The label value contains a comma.'],
    ['a=b', 'The label value contains an equals sign.'],
    ['a\u0007b', 'The label value contains a control character.'],
    ['\nfoo', 'The label value contains a control character.'],
    ['foo\t', 'The label value contains a control character.'],
    [' foo\u007f', 'The label value contains a control character.'],
    ['a\u0080b', 'The label value contains a control character.'],
    ['a\u0085b', 'The label value contains a control character.'],
    ['a\u009fb', 'The label value contains a control character.'],
  ])('refuses %p', (value, message) => {
    expect(validateLabelValue(value)).toBe(message);
  });

  it('names the label when given one', () => {
    expect(validateLabelValue('', 'project')).toBe('The value of "project" is empty.');
  });
});

describe('validateLabels', () => {
  it('accepts an empty map and a full one', () => {
    expect(validateLabels({})).toBeNull();
    const ten = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`n${i}`, 'v']));
    expect(validateLabels(ten)).toBeNull();
  });

  it.each([null, [], 'project=x', 3])('refuses the non-object %p', (labels) => {
    expect(validateLabels(labels)).toBe('Labels must be an object of name: value pairs.');
  });

  it('refuses an 11th label', () => {
    const eleven = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`n${i}`, 'v']));
    expect(validateLabels(eleven)).toBe(
      'A key holds at most 10 labels, and this one would hold 11.',
    );
  });

  it('honours a custom maximum', () => {
    expect(validateLabels({ a: '1', b: '2' }, 1)).toContain('at most 1 labels');
  });

  it('names a bad name or a bad value', () => {
    expect(validateLabels({ 'my project': 'x' })).toBe(
      'The label name "my project" contains a space.',
    );
    expect(validateLabels({ project: '' })).toBe('The value of "project" is empty.');
    expect(validateLabels({ project: 3 })).toBe('The value of "project" must be a string.');
  });
});

describe('validateAllowedLabels', () => {
  it('accepts a valid map', () => {
    expect(validateAllowedLabels({})).toBeNull();
    expect(validateAllowedLabels({ project: ['demo', 'other'] })).toBeNull();
  });

  it('refuses a bad shape, a bad name, an empty list or a bad value', () => {
    expect(validateAllowedLabels([])).toContain('must be an object');
    expect(validateAllowedLabels({ Project: ['a'] })).toContain('uppercase');
    expect(validateAllowedLabels({ project: [] })).toBe(
      'The allowed values of "project" must be a non-empty list.',
    );
    expect(validateAllowedLabels({ project: 'a' })).toContain('non-empty list');
    expect(validateAllowedLabels({ project: ['a,b'] })).toBe(
      'The value of "project" contains a comma.',
    );
  });
});

describe('trimLabelValues and trimAllowedLabelValues', () => {
  it('trim values only', () => {
    expect(trimLabelValues({ project: '  web  ' })).toEqual({ project: 'web' });
    expect(trimAllowedLabelValues({ project: [' a ', 'b'] })).toEqual({ project: ['a', 'b'] });
  });
});

describe('parseLabelsHeader', () => {
  it('reads no labels from an absent or blank header', () => {
    expect(parseLabelsHeader(undefined)).toEqual({ labels: {} });
    expect(parseLabelsHeader('')).toEqual({ labels: {} });
    expect(parseLabelsHeader('   ')).toEqual({ labels: {} });
    expect(parseLabelsHeader([])).toEqual({ labels: {} });
  });

  it('parses pairs and trims around names and values', () => {
    expect(parseLabelsHeader('project=weflayr, user = bruno ')).toEqual({
      labels: { project: 'weflayr', user: 'bruno' },
    });
  });

  it('stores the value trimmed after decoding, so " x " and "x" are one value', () => {
    expect(parseLabelsHeader('pad=%20x%20')).toEqual({ labels: { pad: 'x' } });
    const hundred = 'w'.repeat(100);
    expect(parseLabelsHeader(`pad=%20${hundred}%20,ticket=t-1`)).toEqual({
      labels: { pad: hundred, ticket: 't-1' },
    });
  });

  it('accepts characters just past the C1 control range', () => {
    expect(parseLabelsHeader('a=x%C2%A0y')).toEqual({ labels: { a: 'x\u00a0y' } });
    expect(validateLabelValue('caf\u00e9')).toBeNull();
  });

  it('splits on the first "=" only when the rest is percent-encoded', () => {
    expect(parseLabelsHeader('expr=a%3Db')).toEqual({ labels: { expr: 'a=b' } });
  });

  it('percent-decodes a comma into the value', () => {
    expect(parseLabelsHeader('a=x%2Cy')).toEqual({ labels: { a: 'x,y' } });
    expect(parseLabelsHeader('project=a%2Cb')).toEqual({ labels: { project: 'a,b' } });
  });

  it('parses a header sent twice as one list', () => {
    expect(parseLabelsHeader('project=a, client=b')).toEqual({
      labels: { project: 'a', client: 'b' },
    });
    expect(parseLabelsHeader(['project=a', 'client=b'])).toEqual({
      labels: { project: 'a', client: 'b' },
    });
  });

  it('accepts exactly 10 pairs', () => {
    expect(Object.keys(parseLabelsHeader(pairs(10)).labels ?? {})).toHaveLength(10);
  });

  it.each([
    [',,', 'it contains an empty pair'],
    ['a=1,', 'it contains an empty pair'],
    ['project', '"project" has no "=" between name and value'],
    ['a=', 'the value of "a" is empty'],
    ['project=', 'the value of "project" is empty'],
    ['=b', '"=b" has no name before "="'],
    ['=x', '"=x" has no name before "="'],
    ['A=b', 'the label name "A" has uppercase letters, use lowercase'],
    ['Project=x', 'the label name "Project" has uppercase letters, use lowercase'],
    ['my project=x', 'the label name "my project" contains a space'],
    ['a=1,a=2', 'the name "a" appears twice'],
    [pairs(11), 'it carries 11 labels and the limit is 10'],
    ['a=b=c', 'the value of "a" contains an equals sign, percent-encode it as %3D'],
    ['a=%zz', 'the value of "a" is not valid percent-encoding'],
    ['a=x%0Ay', 'the value of "a" contains a control character'],
    ['a=%0Afoo', 'the value of "a" contains a control character'],
    ['a=foo%0A', 'the value of "a" contains a control character'],
    ['a=%09foo%20', 'the value of "a" contains a control character'],
    ['a=ok,b=%0D', 'the value of "b" contains a control character'],
    ['a=x%C2%80y', 'the value of "a" contains a control character'],
    ['a=x%C2%9Fy', 'the value of "a" contains a control character'],
    [`pad=%20${'w'.repeat(101)}%20`, 'the value of "pad" is longer than 100 characters'],
    [`a=${'x'.repeat(101)}`, 'the value of "a" is longer than 100 characters'],
    ['a=%20', 'the value of "a" is empty'],
  ])('refuses %p', (raw, error) => {
    expect(parseLabelsHeader(raw)).toEqual({ error });
  });
});

describe('mergeLabels', () => {
  it('lets the header override the key name by name', () => {
    expect(
      mergeLabels({ team: 'growth', user: 'demo' }, { user: 'bruno', project: 'weflayr' }),
    ).toEqual({ team: 'growth', user: 'bruno', project: 'weflayr' });
  });

  it('treats missing maps as empty', () => {
    expect(mergeLabels(undefined, null)).toEqual({});
    expect(mergeLabels({ a: '1' }, undefined)).toEqual({ a: '1' });
  });
});

describe('checkAllowedLabels', () => {
  it('passes when there is no restriction or every value is allowed', () => {
    expect(checkAllowedLabels(undefined, { project: 'x' })).toBeNull();
    expect(checkAllowedLabels({ project: ['demo', 'other'] }, { project: 'demo' })).toBeNull();
  });

  it('refuses a value outside the list', () => {
    expect(checkAllowedLabels({ project: ['demo'] }, { project: 'hack' })).toEqual({
      name: 'project',
      value: 'hack',
      allowed: ['demo'],
    });
  });

  it('refuses a request with no value for a restricted name', () => {
    expect(checkAllowedLabels({ project: ['demo'] }, {})).toEqual({
      name: 'project',
      value: null,
      allowed: ['demo'],
    });
    expect(checkAllowedLabels({ project: ['demo'] }, undefined)).toEqual({
      name: 'project',
      value: null,
      allowed: ['demo'],
    });
  });
});

describe('ownLabelValue', () => {
  it('reads own properties only', () => {
    expect(ownLabelValue({ project: 'demo' }, 'project')).toBe('demo');
    expect(ownLabelValue({}, 'constructor')).toBeUndefined();
    expect(ownLabelValue({}, 'toString')).toBeUndefined();
    expect(ownLabelValue(undefined, 'project')).toBeUndefined();
    expect(ownLabelValue(null, 'project')).toBeUndefined();
  });
});

describe('checkAllowedLabels on inherited names', () => {
  it('refuses a restricted name the request does not carry, even "constructor"', () => {
    expect(checkAllowedLabels({ constructor: ['x'] }, {})).toEqual({
      name: 'constructor',
      value: null,
      allowed: ['x'],
    });
    expect(checkAllowedLabels({ constructor: ['x'] }, { constructor: 'x' })).toBeNull();
  });
});

describe('findKeyLabelOutsideAllowed', () => {
  it('ignores an inherited property such as "constructor"', () => {
    expect(findKeyLabelOutsideAllowed({}, { constructor: ['x'] })).toBeNull();
  });

  it('passes when the key carries no value or an allowed one', () => {
    expect(findKeyLabelOutsideAllowed({}, { project: ['demo'] })).toBeNull();
    expect(findKeyLabelOutsideAllowed(undefined, undefined)).toBeNull();
    expect(findKeyLabelOutsideAllowed({ project: 'demo' }, { project: ['demo'] })).toBeNull();
  });

  it('names a key label outside its allowed list', () => {
    expect(findKeyLabelOutsideAllowed({ project: 'other' }, { project: ['demo'] })).toEqual({
      name: 'project',
      value: 'other',
      allowed: ['demo'],
    });
  });
});

describe('formatLabel', () => {
  it('prints name: value', () => {
    expect(formatLabel('project', 'weflayr')).toBe('project: weflayr');
  });
});

describe('label analytics constants (S4)', () => {
  it('names the filter prefix, the "no label" series and the filter size', () => {
    expect(LABEL_FILTER_PARAM_PREFIX).toBe('label.');
    expect(NO_LABEL_SERIES_KEY).toBe('__none__');
    expect(MAX_LABEL_FILTERS).toBe(MAX_LABELS_PER_KEY + MAX_LABELS_PER_HEADER);
  });

  it('accepts group_by key or label.<name> only', () => {
    expect(ANALYTICS_GROUP_BY_PATTERN.test('key')).toBe(true);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('label.team')).toBe(true);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('label.a_b-1')).toBe(true);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('label.Team')).toBe(false);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('label.')).toBe(false);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('provider')).toBe(false);
    expect(ANALYTICS_GROUP_BY_PATTERN.test(`label.${'a'.repeat(41)}`)).toBe(false);
  });

  it('exports them from the package root', () => {
    expect(shared.validateLabelFilters).toBe(validateLabelFilters);
    expect(shared.NO_LABEL_SERIES_KEY).toBe(NO_LABEL_SERIES_KEY);
  });
});

describe('validateLabelFilters', () => {
  it('accepts an empty filter and valid pairs', () => {
    expect(validateLabelFilters({})).toBeNull();
    expect(validateLabelFilters({ project: 'website', team: 'growth' })).toBeNull();
  });

  it('accepts a comma or an equals sign in a value, which the header can store', () => {
    expect(validateLabelFilters({ project: 'a,b' })).toBeNull();
    expect(validateLabelFilters({ project: 'a=b' })).toBeNull();
  });

  it('refuses anything but an object', () => {
    const sentence = 'Label filters must be an object of name: value pairs.';
    expect(validateLabelFilters(null)).toBe(sentence);
    expect(validateLabelFilters('project=website')).toBe(sentence);
    expect(validateLabelFilters([['project', 'website']])).toBe(sentence);
  });

  it('refuses more pairs than a request can carry', () => {
    const filters = Object.fromEntries(
      Array.from({ length: MAX_LABEL_FILTERS + 1 }, (_, i) => [`n${i}`, 'v']),
    );
    expect(validateLabelFilters(filters)).toBe(
      `A filter holds at most ${MAX_LABEL_FILTERS} labels, and this one holds ${MAX_LABEL_FILTERS + 1}.`,
    );
    expect(validateLabelFilters({ a: '1', b: '2' }, 1)).toBe(
      'A filter holds at most 1 labels, and this one holds 2.',
    );
  });

  it('names a bad name', () => {
    expect(validateLabelFilters({ Team: 'x' })).toBe(
      'The label name "Team" has uppercase letters, use lowercase.',
    );
  });

  it('names a bad value', () => {
    expect(validateLabelFilters({ team: '' })).toBe('The value of "team" is empty.');
    expect(validateLabelFilters({ team: ['a', 'b'] })).toBe(
      'The value of "team" must be a string.',
    );
    expect(validateLabelFilters({ team: 'a\nb' })).toBe(
      'The value of "team" contains a control character.',
    );
  });
});
