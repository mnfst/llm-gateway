import { describe, it, expect } from 'vitest';
import { keySlug, uniqueKeyName } from '../../src/services/key-name';

describe('key names', () => {
  it('slugifies like the backend', () => {
    expect(keySlug('  Claude Code ')).toBe('claude-code');
    expect(keySlug('My_App -- v2!')).toBe('my-app-v2');
    expect(keySlug('--edge--')).toBe('edge');
    expect(keySlug('!!!')).toBe('');
  });

  it('numbers a name whose slug a key already holds', () => {
    expect(uniqueKeyName('Claude Code', new Set())).toBe('Claude Code');
    expect(uniqueKeyName('Claude Code', new Set(['claude-code']))).toBe('Claude Code 2');
    expect(uniqueKeyName('Claude Code', new Set(['claude-code', 'claude-code-2']))).toBe(
      'Claude Code 3',
    );
  });
});
