import { applyLabelChanges, keyLabelsError } from './key-labels';

describe('applyLabelChanges', () => {
  it('applies set, then unset', () => {
    expect(applyLabelChanges({ a: '1', b: '2' }, { b: '3', c: '4' }, ['a', 'c'])).toEqual({
      b: '3',
    });
  });

  it('leaves the labels alone with no change', () => {
    expect(applyLabelChanges({ a: '1' })).toEqual({ a: '1' });
  });
});

describe('keyLabelsError', () => {
  it('accepts 10 labels within the restriction', () => {
    const ten = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`n${i}`, 'v']));
    expect(keyLabelsError('k', ten, { n0: ['v'] })).toBeNull();
  });

  it('refuses an 11th label', () => {
    const eleven = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`n${i}`, 'v']));
    expect(keyLabelsError('bulk-a', eleven, {})).toBe(
      'Key "bulk-a" would hold 11 labels. A key holds at most 10.',
    );
  });

  it('refuses a label outside the allowed values (C5)', () => {
    expect(keyLabelsError('k', { project: 'x' }, { project: ['demo', 'other'] })).toBe(
      'Key "k" carries project: x, but x is not among the allowed values of project: demo, other.',
    );
  });
});
