import { createRoot } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn();
vi.mock('../../src/services/api/model-deprecations.js', () => ({
  getModelDeprecations: (...args: unknown[]) => mockGet(...args),
}));

import {
  getDeprecation,
  refreshModelDeprecations,
  resetModelDeprecationsStore,
  routedDeprecations,
} from '../../src/services/model-deprecations-store.js';
import { deprecation, routed } from './model-deprecation-fixtures.js';

describe('model deprecations store', () => {
  beforeEach(() => {
    mockGet.mockReset();
    resetModelDeprecationsStore();
  });

  it('is empty before the first fetch', () => {
    expect(getDeprecation('openai', 'gpt-4o-mini-tts')).toBeNull();
    expect(routedDeprecations()).toEqual([]);
  });

  it('serves what the endpoint returned', async () => {
    const item = deprecation();
    const usage = routed();
    mockGet.mockResolvedValue({ items: [item], routed: [usage] });

    await refreshModelDeprecations();

    expect(getDeprecation('openai', 'gpt-4o-mini-tts')).toBe(item);
    expect(routedDeprecations()).toEqual([usage]);
  });

  it('matches the provider through the registry, and the model id exactly', async () => {
    const gemini = deprecation({ provider: 'gemini', model: 'gemini-2.0-flash' });
    const custom = deprecation({ provider: 'Custom:1', model: 'x' });
    mockGet.mockResolvedValue({
      items: [gemini, deprecation({ provider: 'google', model: 'gemini-2.0-flash' }), custom],
      routed: [],
    });

    await refreshModelDeprecations();

    expect(getDeprecation('google', 'gemini-2.0-flash')).toBe(gemini);
    expect(getDeprecation(' Gemini ', 'gemini-2.0-flash')).toBe(gemini);
    expect(getDeprecation('custom:1', 'x')).toBe(custom);
    expect(getDeprecation('gemini', 'Gemini-2.0-Flash')).toBeNull();
    expect(getDeprecation('openai', 'gemini-2.0-flash')).toBeNull();
  });

  it('answers null without a provider or a model', async () => {
    mockGet.mockResolvedValue({ items: [deprecation()], routed: [] });
    await refreshModelDeprecations();

    expect(getDeprecation(undefined, 'gpt-4o-mini-tts')).toBeNull();
    expect(getDeprecation('openai', null)).toBeNull();
    expect(getDeprecation('openai', '')).toBeNull();
  });

  it('shares one request between concurrent refreshes', async () => {
    let release!: (value: unknown) => void;
    mockGet.mockReturnValue(new Promise((resolve) => (release = resolve)));

    const first = refreshModelDeprecations();
    const second = refreshModelDeprecations();
    release({ items: [], routed: [] });
    await Promise.all([first, second]);

    expect(second).toBe(first);
    // while the first was in flight only one request existed...
    expect(mockGet.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('fetches once more after a refresh asked for mid-flight, and only once', async () => {
    let release!: (value: unknown) => void;
    mockGet
      .mockReturnValueOnce(new Promise((resolve) => (release = resolve)))
      .mockResolvedValue({ items: [deprecation({ model: 'gpt-4o' })], routed: [] });

    const first = refreshModelDeprecations();
    void refreshModelDeprecations();
    void refreshModelDeprecations();
    expect(mockGet).toHaveBeenCalledTimes(1);

    release({ items: [], routed: [] });
    await first;
    await vi.waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(getDeprecation('openai', 'gpt-4o')).not.toBeNull());
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('does not fetch again when nothing was asked for mid-flight', async () => {
    mockGet.mockResolvedValue({ items: [], routed: [] });
    await refreshModelDeprecations();
    await Promise.resolve();
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it('keeps the previous answer when a refresh fails', async () => {
    const item = deprecation();
    mockGet.mockResolvedValueOnce({ items: [item], routed: [] });
    await refreshModelDeprecations();
    mockGet.mockRejectedValueOnce(new Error('offline'));

    await expect(refreshModelDeprecations()).resolves.toBeUndefined();

    expect(getDeprecation('openai', 'gpt-4o-mini-tts')).toBe(item);
  });

  it('drops the answer of a fetch that a reset outlived', async () => {
    let release!: (value: unknown) => void;
    mockGet.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    const stale = refreshModelDeprecations();

    resetModelDeprecationsStore();
    mockGet.mockResolvedValueOnce({ items: [], routed: [routed()] });
    const fresh = refreshModelDeprecations();
    release({ items: [deprecation()], routed: [] });
    await Promise.all([stale, fresh]);

    expect(getDeprecation('openai', 'gpt-4o-mini-tts')).toBeNull();
    expect(routedDeprecations()).toHaveLength(1);
  });

  it('can be seeded directly, and is reactive', () => {
    createRoot((dispose) => {
      resetModelDeprecationsStore({ items: [deprecation()], routed: [] });
      expect(getDeprecation('openai', 'gpt-4o-mini-tts')?.level).toBe('scheduled');

      resetModelDeprecationsStore({ items: [deprecation({ level: 'retired' })], routed: [] });
      expect(getDeprecation('openai', 'gpt-4o-mini-tts')?.level).toBe('retired');
      dispose();
    });
  });
});
