import { describe, it, expect } from 'vitest';
import { KEY_FALLBACK_ICON, keyIcon } from '../../src/services/key-icon';

describe('keyIcon', () => {
  it("returns the tool's logo when the key has a known tool", () => {
    expect(keyIcon('openclaw', 'personal')).not.toBe(KEY_FALLBACK_ICON);
    expect(keyIcon('openclaw', 'personal')).toMatch(/^\/icons\//);
  });

  it('returns the generic key icon for a key without a tool or with an unknown one', () => {
    expect(keyIcon(null, null)).toBe(KEY_FALLBACK_ICON);
    expect(keyIcon(undefined, undefined)).toBe(KEY_FALLBACK_ICON);
    expect(keyIcon('retired-tool', null)).toBe(KEY_FALLBACK_ICON);
  });
});
