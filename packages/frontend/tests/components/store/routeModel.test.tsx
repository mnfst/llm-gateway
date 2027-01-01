import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import type { ModelItem, ModelKey, StoreOffer } from 'manifest-shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getModelKeys: vi.fn(),
  defaultTier: vi.fn(),
  addToKey: vi.fn(),
  success: vi.fn(),
  reload: vi.fn(),
}));
vi.mock('../../../src/services/api/store.js', () => ({ getModelKeys: api.getModelKeys }));
vi.mock('../../../src/services/toast-store.js', () => ({ toast: { success: api.success } }));
vi.mock('../../../src/services/route-model.js', async (actual) => ({
  ...(await actual<object>()),
  defaultTier: api.defaultTier,
  addToKey: api.addToKey,
}));

import RouteModelPanel from '../../../src/components/store/RouteModelPanel';
import { usePanel } from '../../../src/services/panel';

const offer = (provider: string, over: Partial<StoreOffer> = {}): StoreOffer => ({
  provider,
  provider_name: provider.toUpperCase(),
  auth_type: 'api_key',
  model: 'lite',
  request_model: null,
  input_price: 1,
  output_price: 2,
  context_window: null,
  connections: [{ id: `c-${provider}`, label: 'Work', active: true }],
  ...over,
});
const LITE = {
  kind: 'model',
  id: 'gemini/lite',
  name: 'Lite',
  offers: [offer('gemini'), offer('openrouter'), offer('bedrock', { connections: [] })],
} as unknown as ModelItem;
const FLASH = {
  id: 'gemini/flash',
  name: 'Flash',
  offers: [offer('gemini', { model: 'flash' })],
} as unknown as ModelItem;
const key = (name: string, over: Partial<ModelKey> = {}): ModelKey => ({
  name,
  display_name: name.toUpperCase(),
  platform: null,
  can_use: true,
  limited: false,
  routes: [],
  named: null,
  redirects: [],
  ...over,
});
const store = {
  all: () => [LITE, FLASH],
  find: (id: string) => [LITE, FLASH].find((item) => item.id === id),
  reload: api.reload,
};
const flash = { provider: 'gemini', authType: 'api_key', model: 'flash' };

function open(address = '/models?panel=route:gemini/lite') {
  const history = createMemoryHistory();
  history.set({ value: address });
  const Page = () => {
    const panel = usePanel();
    return (
      <>
        <button onClick={() => panel.push('route', 'gemini/lite')}>deeper</button>
        <RouteModelPanel store={store as never} panel={panel} />
      </>
    );
  };
  render(() => (
    <MemoryRouter history={history}>
      <Route path="/models" component={Page} />
    </MemoryRouter>
  ));
  return history;
}
const save = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;

beforeEach(() => {
  vi.clearAllMocks();
  api.getModelKeys.mockResolvedValue([key('hermes'), key('atlas'), key('off', { can_use: false })]);
  api.defaultTier.mockResolvedValue({ override_route: flash, fallback_routes: [flash] });
  api.addToKey.mockResolvedValue(async () => undefined);
});

describe('Use a model in a key', () => {
  it('puts the model in the routing of the key picked, through the provider picked', async () => {
    const undo = vi.fn(async () => undefined);
    api.addToKey.mockResolvedValue(undo);
    const history = open();
    fireEvent.click(await screen.findByRole('radio', { name: 'HERMES' }));
    expect((screen.getByRole('radio', { name: /OFF/ }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByTitle('Limited to other models')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: /BEDROCK/ })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /OPENROUTER/ }));
    expect(save().disabled).toBe(true);
    expect(await screen.findByText('Takes the place of Flash')).toBeTruthy();
    // The quick setup has two places; the routing page of the key has them all.
    expect(
      screen.getByRole('link', { name: /Set up the routing of/ }).getAttribute('href'),
    ).toMatch(/^\/keys\/.+\/routing$/);
    fireEvent.click(screen.getByRole('radio', { name: /Main model/ }));
    fireEvent.click(save());
    await waitFor(() =>
      expect(api.addToKey).toHaveBeenCalledWith(
        'hermes',
        { provider: 'openrouter', authType: 'api_key', model: 'lite' },
        'main',
      ),
    );
    await waitFor(() => expect(history.get()).not.toContain('panel='));
    expect(api.success.mock.calls[0]![0]).toBe('Lite is the main model of HERMES');
    expect(api.reload).toHaveBeenCalled();
    api.success.mock.calls[0]![2].run();
    await waitFor(() => expect(undo).toHaveBeenCalled());
    // An undo that fails leaves the routing as it is now, and says nothing more.
    undo.mockRejectedValueOnce(new Error('changed since'));
    api.success.mock.calls[0]![2].run();
    await waitFor(() => expect(undo).toHaveBeenCalledTimes(2));
  });

  it('adds it as a fallback, and goes back when the panel was deeper', async () => {
    api.getModelKeys.mockResolvedValue([key('hermes')]);
    api.defaultTier.mockResolvedValue({ override_route: { ...flash, model: 'other' } });
    const history = open('/models?panel=add');
    fireEvent.click(screen.getByText('deeper'));
    expect(await screen.findByText('Takes the place of other')).toBeTruthy();
    expect((screen.getByRole('radio', { name: 'HERMES' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /Fallback/ }));
    fireEvent.click(save());
    await waitFor(() => expect(history.get()).toContain('panel=add'));
    expect(api.addToKey.mock.calls[0]![2]).toBe('fallback');
    expect(api.success.mock.calls[0]![0]).toBe('Lite is a fallback of HERMES');
  });

  it('goes back to what the panel showed before', async () => {
    const history = open('/models?panel=add');
    fireEvent.click(screen.getByText('deeper'));
    fireEvent.click(await screen.findByRole('button', { name: /Back/ }));
    await waitFor(() => expect(history.get()).toContain('panel=add'));
  });

  it('says when a key has every fallback it can hold, or takes every request', async () => {
    api.defaultTier.mockResolvedValue({
      override_route: null,
      fallback_routes: Array(5).fill(flash),
    });
    open();
    fireEvent.click(await screen.findByRole('radio', { name: 'HERMES' }));
    expect(await screen.findByText('This key has 5 fallbacks already')).toBeTruthy();
    expect((screen.getByRole('radio', { name: /Fallback/ }) as HTMLInputElement).disabled).toBe(
      true,
    );
    expect(screen.getByText('Takes every request')).toBeTruthy();
  });

  it('keeps the choice when the change fails', async () => {
    api.addToKey.mockRejectedValue(new Error('no'));
    const history = open();
    fireEvent.click(await screen.findByRole('radio', { name: 'HERMES' }));
    fireEvent.click(screen.getByRole('radio', { name: /Main model/ }));
    fireEvent.click(save());
    await waitFor(() => expect(save().disabled).toBe(false));
    expect(history.get()).toContain('panel=route');
    expect(api.success).not.toHaveBeenCalled();
  });

  it('says when no key can use the model', async () => {
    api.getModelKeys.mockResolvedValue([key('off', { can_use: false })]);
    open();
    expect(await screen.findByText(/No key can use Lite yet/)).toBeTruthy();
  });

  it('says when the keys do not load, and cancels', async () => {
    api.getModelKeys.mockRejectedValue(new Error('down'));
    const history = open();
    expect(await screen.findByText('Your keys could not be loaded.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(history.get()).not.toContain('panel='));
  });

  it('shows nothing for a model the store does not have', async () => {
    api.getModelKeys.mockResolvedValue([key('hermes')]);
    api.defaultTier.mockRejectedValue(new Error('gone'));
    const history = open('/models?panel=route:nope/x');
    fireEvent.click(await screen.findByRole('radio', { name: 'HERMES' }));
    expect(screen.getByRole('dialog', { name: 'Use nope/x' })).toBeTruthy();
    expect(await screen.findByText('Takes every request')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Main model/ }));
    expect(save().disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(history.get()).not.toContain('panel='));
  });
});
