import { afterEach, describe, expect, it, vi } from 'vitest';
import { rememberDestination, takeDestination } from '../../src/services/pending-destination';

const KEY = 'manifest_pending_destination';

describe('pending destination', () => {
  afterEach(() => {
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps a page until it is read once', () => {
    rememberDestination('/models/openai/gpt-5');
    expect(takeDestination()).toBe('/models/openai/gpt-5');
    expect(takeDestination()).toBeNull();
  });

  it('never keeps an address outside the dashboard', () => {
    rememberDestination('https://evil.example/models');
    rememberDestination('//evil.example');
    expect(localStorage.getItem(KEY)).toBeNull();
    localStorage.setItem(KEY, JSON.stringify({ path: '//evil.example', at: Date.now() }));
    expect(takeDestination()).toBeNull();
  });

  it('forgets a page asked for more than a day ago', () => {
    vi.useFakeTimers();
    rememberDestination('/models/openai/gpt-5');
    vi.advanceTimersByTime(24 * 60 * 60 * 1000 + 1);
    expect(takeDestination()).toBeNull();
  });

  it('ignores what it cannot read', () => {
    localStorage.setItem(KEY, '{not json');
    expect(takeDestination()).toBeNull();
    localStorage.setItem(KEY, JSON.stringify({ path: 3 }));
    expect(takeDestination()).toBeNull();
    localStorage.setItem(KEY, 'null');
    expect(takeDestination()).toBeNull();
  });

  it('still works without storage', () => {
    const broken = {
      setItem: () => {
        throw new Error('off');
      },
      getItem: () => {
        throw new Error('off');
      },
    };
    vi.stubGlobal('localStorage', broken);
    expect(() => rememberDestination('/models/openai/gpt-5')).not.toThrow();
    expect(takeDestination()).toBeNull();
    vi.unstubAllGlobals();
  });
});
