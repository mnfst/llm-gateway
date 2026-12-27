import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { forgetReload, hasReloaded, rememberReload } from '../../src/services/chunk-reload-flag';

describe('chunk reload flag', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('remembers one chunk at a time', () => {
    expect(hasReloaded('a')).toBe(false);
    expect(rememberReload('a')).toBe(true);
    expect(hasReloaded('a')).toBe(true);
    expect(hasReloaded('b')).toBe(false);
    forgetReload('a');
    expect(hasReloaded('a')).toBe(false);
  });

  it('never allows a reload when storage is blocked', () => {
    const denied = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.stubGlobal('sessionStorage', { getItem: denied, setItem: denied, removeItem: denied });
    expect(hasReloaded('a')).toBe(true);
    expect(rememberReload('a')).toBe(false);
    expect(() => forgetReload('a')).not.toThrow();
  });
});
