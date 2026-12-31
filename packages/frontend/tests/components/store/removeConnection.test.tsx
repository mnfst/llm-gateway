import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getModelUses: vi.fn(),
  removeConnection: vi.fn(),
  success: vi.fn(),
}));
vi.mock('../../../src/services/api/store.js', () => api);
vi.mock('../../../src/services/toast-store.js', () => ({ toast: { success: api.success } }));

import RemoveConnectionPanel from '../../../src/components/store/RemoveConnectionPanel';
import { usePanel } from '../../../src/services/panel';
import type { StoreData } from '../../../src/services/store-data';

const route = (id: string) => ({ provider: 'openai', authType: 'api_key', model: id });
const choice = (id: string, connection: string) => ({
  ...route(id),
  item_id: `openai/${id}`,
  name: id.toUpperCase(),
  provider_name: 'OpenAI',
  connections: [connection],
  context_window: null,
  features: [],
  output_modalities: null,
  input_price: 1,
  output_price: 1,
  compare_price: 1,
});
const ref = {
  key: 'hermes',
  where: 'tier',
  where_name: 'default',
  role: 'primary',
  position: 0,
  route: route('a'),
};
const USES = {
  uses: [
    {
      ...ref,
      live: true,
      listed: route('a'),
      item_id: 'openai/a',
      name: 'A',
      requests: null,
      has_params: false,
    },
  ],
  keys: [
    {
      name: 'hermes',
      display_name: 'Hermes',
      platform: null,
      allowed: null,
      connections: ['c1', 'c2'],
    },
  ],
  choices: [choice('a', 'c1'), choice('c', 'c2')],
};
const onRemoved = vi.fn();

function show(address = '/models?panel=remove:c1') {
  const history = createMemoryHistory();
  history.set({ value: address });
  render(() => (
    <MemoryRouter history={history}>
      <Route
        path="/models"
        component={() => {
          const store = {
            connections: () => [
              { id: 'c1', provider: 'openai', name: 'OpenAI', label: 'Work', authType: 'api_key' },
            ],
          };
          const panel = usePanel();
          return (
            <RemoveConnectionPanel
              panel={panel}
              store={store as unknown as StoreData}
              onRemoved={onRemoved}
            />
          );
        }}
      />
    </MemoryRouter>
  ));
  return history;
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  for (const mock of [...Object.values(api), onRemoved]) mock.mockReset();
  api.getModelUses.mockResolvedValue({ uses: [], keys: [], choices: [] });
  api.removeConnection.mockResolvedValue({ ok: true, changes: [], undo: null });
});

describe('RemoveConnectionPanel', () => {
  it('stays closed on another view', () => {
    show('/models?panel=add');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes from its own button', async () => {
    const history = show();
    click('Close');
    await waitFor(() => expect(history.get()).toBe('/models'));
  });

  it('removes a connection no key routes to, and says what it keeps', async () => {
    const history = show();
    expect(screen.getByRole('heading').textContent).toContain('Remove OpenAI');
    expect(screen.getByText(/stay in your history/)).toBeTruthy();
    await waitFor(() => expect(api.getModelUses).toHaveBeenCalledWith({}));
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Remove' }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    click('Remove');
    await waitFor(() => expect(onRemoved).toHaveBeenCalled());
    expect(api.removeConnection).toHaveBeenCalledWith('c1', {});
    expect(api.success).toHaveBeenCalledWith('Connection removed');
    expect(history.get()).toBe('/models');
  });

  it('asks to fix the routes first, then removes and replaces in one call', async () => {
    api.getModelUses.mockResolvedValue(USES);
    api.removeConnection.mockResolvedValue({ ok: true, changes: [ref], undo: null });
    show();
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('⚠ Hermes uses 1'),
    );
    expect(screen.getByText(/Keys still route to it/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();

    click('Fix 1 issue');
    expect(screen.getByRole('heading').textContent).toContain('Fix 1 issue');
    expect((screen.getByLabelText('Default routing') as HTMLSelectElement).value).toBe(
      'openai::api_key::c',
    );
    click('Done');
    click('Remove');
    await waitFor(() => expect(onRemoved).toHaveBeenCalled());
    expect(api.removeConnection).toHaveBeenCalledWith('c1', {
      replacements: [{ ...ref, to: route('c') }],
    });
    expect(api.success).toHaveBeenCalledWith('Connection removed · 1 use replaced');
  });

  it('goes back from the issues, keeps the connection, or stays open when the server refuses', async () => {
    api.getModelUses.mockResolvedValue(USES);
    api.removeConnection.mockRejectedValueOnce(new Error('refused'));
    const history = show();
    fireEvent.click(await screen.findByRole('button', { name: 'Fix 1 issue' }));
    click(/Remove OpenAI/);
    click('Remove');
    await waitFor(() => expect(api.removeConnection).toHaveBeenCalled());
    expect(onRemoved).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
    click('Keep it');
    await waitFor(() => expect(history.get()).toBe('/models'));
  });

  it('still removes when the uses cannot be read: the server checks them', async () => {
    api.getModelUses.mockRejectedValue(new Error('down'));
    show('/models?panel=remove:gone');
    expect(screen.getByRole('heading').textContent).toBe('Remove');
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Remove' }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    click('Remove');
    await waitFor(() => expect(api.removeConnection).toHaveBeenCalledWith('gone', {}));
  });
});
