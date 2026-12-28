import { describe, it, expect } from 'vitest';
import { formatParamValue } from '../../src/components/MessageDetailsSections';

describe('formatParamValue', () => {
  it.each([
    ['high', 'high'],
    [42, '42'],
    [true, 'true'],
    [null, 'null'],
    [undefined, '—'],
    [{ type: 'disabled' }, '{\n  "type": "disabled"\n}'],
  ])('renders %j as %j', (value, expected) => {
    expect(formatParamValue(value)).toBe(expected);
  });
});
