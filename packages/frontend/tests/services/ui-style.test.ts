import { describe, it, expect, afterEach, vi } from 'vitest';
import { UI_STYLE_KEY, loadUiStyle, setUiStyle, uiStyle } from '../../src/services/ui-style';

afterEach(() => {
  vi.restoreAllMocks();
  setUiStyle('classic');
});

describe('ui style', () => {
  it('defaults to classic and reads a saved focus choice', () => {
    localStorage.removeItem(UI_STYLE_KEY);
    expect(loadUiStyle()).toBe('classic');
    localStorage.setItem(UI_STYLE_KEY, 'focus');
    expect(loadUiStyle()).toBe('classic'); // Focus is hidden for now
    localStorage.setItem(UI_STYLE_KEY, 'weird');
    expect(loadUiStyle()).toBe('classic');
  });

  it('switches and persists, clearing the key for classic', () => {
    setUiStyle('focus');
    expect(uiStyle()).toBe('focus');
    expect(localStorage.getItem(UI_STYLE_KEY)).toBe('focus');
    setUiStyle('classic');
    expect(uiStyle()).toBe('classic');
    expect(localStorage.getItem(UI_STYLE_KEY)).toBeNull();
  });

  it('survives storage that throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    expect(loadUiStyle()).toBe('classic');
    setUiStyle('focus');
    expect(uiStyle()).toBe('focus');
  });
});
