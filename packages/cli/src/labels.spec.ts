import {
  LABEL_NAME_PATTERN,
  LABEL_VALUE_MAX_LENGTH,
  MAX_LABELS_PER_KEY,
  RESERVED_LABEL_NAMES,
  formatLabels,
  labelNameError,
  labelValueError,
  parseAllowLabelFlags,
  parseLabelFlags,
} from './labels';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const shared = require('manifest-shared');

describe('CLI label rules', () => {
  it('match manifest-shared (drift guard)', () => {
    expect(LABEL_NAME_PATTERN.source).toBe(shared.LABEL_NAME_PATTERN.source);
    expect(LABEL_VALUE_MAX_LENGTH).toBe(shared.LABEL_VALUE_MAX_LENGTH);
    expect(MAX_LABELS_PER_KEY).toBe(shared.MAX_LABELS_PER_KEY);
    expect(RESERVED_LABEL_NAMES).toEqual(shared.RESERVED_LABEL_NAMES);
  });

  it.each([
    'project',
    'a',
    'team_2',
    'x-y',
    'Project',
    'my project',
    '',
    '-x',
    'a'.repeat(41),
    'constructor',
    'prototype',
    '__proto__',
  ])('accepts the name %j exactly when manifest-shared does', (name) => {
    expect(labelNameError(name) === null).toBe(shared.validateLabelName(name) === null);
  });

  it.each([
    'weflayr',
    'Acme Corp',
    ' padded ',
    '',
    '   ',
    'a,b',
    'a=b',
    'a\u0007',
    '\nfoo',
    'a\u0085',
    '\u0080x',
    'a\u009f',
    'a\u00a0b',
    'v'.repeat(101),
  ])('accepts the value %j exactly when manifest-shared does', (value) => {
    expect(labelValueError('n', value) === null).toBe(
      shared.validateLabelValue(value, 'n') === null,
    );
  });

  it('refuses the C1 control characters U+0080-U+009F', () => {
    for (const value of ['a\u0080', 'a\u0085b', '\u009f']) {
      expect(labelValueError('n', value)).toBe('The value of "n" contains a control character.');
    }
    expect(labelValueError('n', 'a\u00a0b')).toBeNull();
  });

  it('validates a flag value before trimming it, then sends it trimmed', () => {
    expect(parseLabelFlags(['project= weflayr '])).toEqual({ project: 'weflayr' });
    expect(() => parseLabelFlags(['project=weflayr\n'])).toThrow(
      'The value of "project" contains a control character.',
    );
    expect(parseAllowLabelFlags(['project= a , b'])).toEqual({ project: ['a', 'b'] });
    expect(() => parseAllowLabelFlags(['project=a,\tb'])).toThrow('contains a control character');
  });

  it('refuses the reserved names with the shared sentence (LEAD-D9)', () => {
    expect(labelNameError('__proto__')).toBe('The label name "__proto__" is reserved.');
    expect(labelNameError('constructor')).toBe(shared.validateLabelName('constructor'));
  });

  it('formats a label map as "name: value" pairs', () => {
    expect(formatLabels({ project: 'x', team: 'y' })).toBe('project: x, team: y');
    // Database order puts shorter names first; the column sorts by name.
    expect(formatLabels({ team: 'y', project: 'x', client: 'z' })).toBe(
      'client: z, project: x, team: y',
    );
    expect(formatLabels(undefined)).toBe('');
    expect(formatLabels(null)).toBe('');
  });
});
