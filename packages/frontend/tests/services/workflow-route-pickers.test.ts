import { describe, expect, it, vi } from 'vitest';
import { createRoutePickers } from '../../src/services/workflow-route-pickers';

const open = () => {
  const writes = { setModel: vi.fn().mockResolvedValue('set'), addFallback: vi.fn() };
  return { writes, pickers: createRoutePickers(writes) };
};

describe('the model pickers of the canvas', () => {
  it('opens the picker of a route, and closes it', () => {
    const { pickers } = open();
    expect(pickers.open()).toBe(false);
    pickers.openModel('default');
    expect(pickers.modelSlot()).toBe('default');
    expect(pickers.streamOnly()).toBe(false);
    expect(pickers.open()).toBe(true);
    pickers.closeModel();
    expect(pickers.modelSlot()).toBeNull();
    expect(pickers.open()).toBe(false);
  });

  it('only offers models that can stream when it replaces one that cannot', () => {
    const { pickers } = open();
    pickers.openModel('tier-1', true);
    expect(pickers.streamOnly()).toBe(true);
    pickers.closeModel();
    pickers.openFallback('tier-1');
    expect(pickers.streamOnly()).toBe(false);
    expect(pickers.fallbackSlot()).toBe('tier-1');
    expect(pickers.open()).toBe(true);
    pickers.openFallback('tier-1', 0);
    expect(pickers.streamOnly()).toBe(true);
  });

  it('writes the model picked at once, and closes', async () => {
    const { pickers, writes } = open();
    pickers.openModel('default');
    await expect(pickers.pickModel('default', 'gpt-x', 'openai', 'api_key', 'Work')).resolves.toBe(
      'set',
    );
    expect(pickers.modelSlot()).toBeNull();
    expect(writes.setModel).toHaveBeenCalledExactlyOnceWith(
      'default',
      'gpt-x',
      'openai',
      'api_key',
      'Work',
    );
  });

  it('adds the fallback picked', () => {
    const { pickers, writes } = open();
    pickers.openFallback('tier-1');
    pickers.pickFallback('tier-1', 'gpt-y', 'openai');
    expect(pickers.fallbackSlot()).toBeNull();
    expect(writes.addFallback).toHaveBeenCalledExactlyOnceWith(
      'tier-1',
      'gpt-y',
      'openai',
      undefined,
      undefined,
      undefined,
    );
  });

  it('puts the pick in the place of the fallback it replaces, even once the picker has closed', () => {
    const { pickers, writes } = open();
    pickers.openFallback('default', 2);
    // The picker of the routing page closes itself before it hands the pick over.
    pickers.closeFallback();
    pickers.pickFallback('default', 'gpt-y', 'openai', 'api_key');
    expect(writes.addFallback.mock.lastCall![5]).toBe(2);
    // The next pick replaces nothing unless it says so.
    pickers.openFallback('default');
    pickers.pickFallback('default', 'gpt-z', 'openai');
    expect(writes.addFallback.mock.lastCall![5]).toBeUndefined();
  });
});
