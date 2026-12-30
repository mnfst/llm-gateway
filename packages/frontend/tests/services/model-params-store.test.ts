import { createSignal } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createModelParamsStore } from '../../src/services/model-params-store';
import { closeRoutes, inRoot, resetRouting, routing } from './workflow-routes.mocks';

vi.mock('../../src/services/api.js', async () =>
  (await import('./workflow-routes.mocks')).routingApiMock(),
);

const row = (model: string, params: Record<string, unknown>, scope = 'tier:default') => ({
  scope,
  provider: 'OpenAI',
  authType: 'api_key' as const,
  model,
  params,
});

async function openStore(key = 'demo') {
  const [name, openKey] = createSignal(key);
  const store = inRoot(() => createModelParamsStore(name));
  await vi.waitFor(() => expect(routing.listModelParams).toHaveBeenCalledWith(key));
  await Promise.resolve();
  return { store, openKey };
}

beforeEach(resetRouting);
afterEach(closeRoutes);

describe('the saved parameters of a key', () => {
  it('gives the values saved for a model on a route, whatever the case of the provider', async () => {
    routing.listModelParams.mockResolvedValue([
      row('gpt-x', { temperature: 0.2 }),
      row('gpt-x', { temperature: 0.9 }, 'header:tier-1'),
    ]);
    const { store } = await openStore();
    await vi.waitFor(() =>
      expect(store.get('tier:default', 'openai', 'api_key', 'gpt-x')).toEqual({ temperature: 0.2 }),
    );
    expect(store.get('header:tier-1', 'openai', 'api_key', 'gpt-x')).toEqual({ temperature: 0.9 });
    expect(store.get('tier:default', 'openai', 'subscription', 'gpt-x')).toBeNull();
    expect(store.get('tier:default', 'openai', 'api_key', 'gpt-y')).toBeNull();
    expect(store.get('tier:default', 'anthropic', 'api_key', 'gpt-x')).toBeNull();
  });

  it('has nothing while the values load, and when they could not be read', async () => {
    routing.listModelParams.mockRejectedValue(new Error('offline'));
    const { store } = await openStore();
    expect(store.get('tier:default', 'openai', 'api_key', 'gpt-x')).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.get('tier:default', 'openai', 'api_key', 'gpt-x')).toBeNull();
  });

  it('saves new values, replaces them, and takes them away', async () => {
    const { store } = await openStore();
    await vi.waitFor(() => expect(store.get('s', 'openai', 'api_key', 'gpt-x')).toBeNull());
    routing.setModelParams.mockResolvedValueOnce(row('gpt-x', { temperature: 0.1 }));
    await store.set('tier:default', 'openai', 'api_key', 'gpt-x', { temperature: 0.1 });
    expect(routing.setModelParams).toHaveBeenCalledExactlyOnceWith('demo', {
      scope: 'tier:default',
      provider: 'openai',
      authType: 'api_key',
      model: 'gpt-x',
      params: { temperature: 0.1 },
    });
    expect(store.get('tier:default', 'openai', 'api_key', 'gpt-x')).toEqual({ temperature: 0.1 });
    routing.setModelParams.mockResolvedValueOnce(row('gpt-x', { temperature: 0.5 }));
    await store.set('tier:default', 'openai', 'api_key', 'gpt-x', { temperature: 0.5 });
    expect(store.get('tier:default', 'openai', 'api_key', 'gpt-x')).toEqual({ temperature: 0.5 });

    routing.deleteModelParams.mockResolvedValue({ ok: true });
    await store.set('tier:default', 'openai', 'api_key', 'gpt-x', null);
    expect(routing.deleteModelParams).toHaveBeenCalledExactlyOnceWith('demo', {
      scope: 'tier:default',
      provider: 'openai',
      authType: 'api_key',
      model: 'gpt-x',
    });
    expect(store.get('tier:default', 'openai', 'api_key', 'gpt-x')).toBeNull();
  });

  it('never shows the values of the key before, nor writes an answer onto another key', async () => {
    routing.listModelParams.mockResolvedValue([row('gpt-x', { temperature: 0.2 })]);
    const { store, openKey } = await openStore();
    await vi.waitFor(() =>
      expect(store.get('tier:default', 'openai', 'api_key', 'gpt-x')).not.toBeNull(),
    );
    let saved!: (value: unknown) => void;
    routing.setModelParams.mockReturnValue(new Promise((resolve) => (saved = resolve)));
    const saving = store.set('tier:default', 'openai', 'api_key', 'gpt-y', { temperature: 1 });
    routing.listModelParams.mockReturnValue(new Promise(() => {}));
    openKey('other');
    expect(store.get('tier:default', 'openai', 'api_key', 'gpt-x')).toBeNull();
    saved(row('gpt-y', { temperature: 1 }));
    await saving;
    expect(store.get('tier:default', 'openai', 'api_key', 'gpt-y')).toBeNull();
  });
});
