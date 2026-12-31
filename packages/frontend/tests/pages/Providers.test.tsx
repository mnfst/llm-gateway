import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import { MetaProvider } from '@solidjs/meta';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getStoreModels = vi.fn();
const getStoreUsage = vi.fn();
const getProviders = vi.fn();
vi.mock('../../src/services/api/store.js', () => ({
  getStoreModels: () => getStoreModels(),
  getStoreUsage: () => getStoreUsage(),
}));
vi.mock('../../src/services/api/providers.js', () => ({ getProviders: () => getProviders() }));
vi.mock('../../src/services/setup-status.js', () => ({ checkIsSelfHosted: async () => true }));

vi.mock('../../src/services/provider-catalog-store.js', async (actual) => ({
  ...(await actual<object>()),
  offeredProviderDefs: (kind: string) =>
    kind === 'local' ? [] : [{ id: 'openai', name: 'OpenAI' }],
}));
vi.mock('../../src/components/store/ConnectPanel.jsx', () => ({
  default: (props: any) => (
    <p data-testid="panel">{`${props.panel.view()?.kind ?? 'closed'}:${props.panel.view()?.id ?? ''}`}</p>
  ),
}));
vi.mock('../../src/components/store/ChooseModelsPanel.jsx', () => ({ default: () => null }));
vi.mock('../../src/components/store/RemoveConnectionPanel.jsx', () => ({
  default: (props: any) => (
    <button data-testid="removed" onClick={props.onRemoved}>
      removed
    </button>
  ),
}));

import Providers from '../../src/pages/Providers';

const row = (id: string, over: object = {}) => ({
  id,
  label: 'Default',
  key_prefix: null,
  priority: 0,
  connected_at: '',
  updated_at: '2026-01-02T00:00:00.000Z',
  models_fetched_at: null,
  cached_model_count: 40,
  active_model_count: 12,
  is_active: true,
  ...over,
});
const CONNECTED = {
  providers: [
    { provider: 'openai', auth_type: 'api_key', display_name: 'OpenAI', connections: [row('k1')] },
    {
      provider: 'openai',
      auth_type: 'subscription',
      display_name: 'OpenAI',
      connections: [row('s1', { label: 'Work', is_active: false, cached_model_count: 0 })],
    },
  ],
  model_counts: {},
};

function open() {
  const history = createMemoryHistory();
  history.set({ value: '/providers' });
  render(() => (
    <MetaProvider>
      <MemoryRouter history={history}>
        <Route path="/providers" component={Providers} />
      </MemoryRouter>
    </MetaProvider>
  ));
  return history;
}
const panel = () => screen.getByTestId('panel').textContent;

beforeEach(() => {
  getStoreModels.mockReset().mockResolvedValue([]);
  getStoreUsage.mockReset().mockResolvedValue({
    models: [],
    connections: [
      {
        connection_id: 'k1',
        auth_type: 'api_key',
        attempts: 2,
        succeeded: 2,
        tokens: 10,
        cost_usd: 4.5,
        last_used_at: '2026-01-02T00:00:00.000Z',
        last_success_at: '2026-01-02T00:00:00.000Z',
        last_refused_at: null,
      },
    ],
  });
  getProviders.mockReset().mockResolvedValue(CONNECTED);
});

describe('Providers page', () => {
  it('shows a table with one line per connection, named by its provider', async () => {
    open();
    await screen.findByRole('table');
    const lines = () => screen.getAllByRole('row').slice(1);
    expect(screen.getAllByRole('columnheader').map((heading) => heading.textContent)).toEqual([
      'Provider',
      'Connection name',
      'Paid by',
      'Status',
      'Models',
      'Last 30 days',
      '',
    ]);
    await waitFor(() =>
      expect(lines()[0]!.textContent).toBe(
        'OpenAIDefaultPay per useConnected12 of 40 models on$4.50',
      ),
    );
    expect(lines()[1]!.textContent).toBe('OpenAIWorkSubscriptionDisconnectedNo modelNo request');
    expect(within(lines()[1]!).getByText('Disconnected').getAttribute('title')).toBe(
      'Disconnected. No request can use it.',
    );
    expect(within(lines()[0]!).getByText('Connected').getAttribute('title')).toBeNull();
    expect(within(lines()[0]!).getByRole('link').getAttribute('href')).toBe(
      '/models/connections/k1',
    );
  });

  it('adds a key or a subscription to a provider from the menu of its line', async () => {
    open();
    const menu = await screen.findByRole('button', { name: 'Actions for OpenAI · Default' });
    fireEvent.click(menu);
    fireEvent.click(screen.getByText('Add a key'));
    await waitFor(() => expect(panel()).toBe('connect:api_key:openai'));
    fireEvent.click(menu);
    fireEvent.click(screen.getByText('Add a subscription'));
    await waitFor(() => expect(panel()).toBe('connect:subscription:openai'));
    fireEvent.click(screen.getByRole('button', { name: 'Add a provider' }));
    await waitFor(() => expect(panel()).toBe('add:'));
  });

  it('acts on a connection from the menu of its line', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for OpenAI · Default' }));
    fireEvent.click(screen.getByText('Choose models'));
    await waitFor(() => expect(panel()).toBe('models:k1'));
    fireEvent.click(screen.getByRole('button', { name: 'Actions for OpenAI · Default' }));
    fireEvent.click(screen.getByText('Replace key'));
    await waitFor(() => expect(panel()).toBe('key:k1'));
    fireEvent.click(screen.getByRole('button', { name: 'Actions for OpenAI · Default' }));
    fireEvent.click(screen.getByText('Remove'));
    await waitFor(() => expect(panel()).toBe('remove:k1'));

    // A connection that is off has no model to choose.
    fireEvent.click(screen.getByRole('button', { name: 'Actions for OpenAI · Work' }));
    expect(screen.queryByText('Choose models')).toBeNull();
    fireEvent.click(screen.getByText('Reconnect'));
    await waitFor(() => expect(panel()).toBe('connect:subscription:openai'));
  });

  it('reads the connections again after a removal', async () => {
    open();
    await screen.findByRole('table');
    const calls = getProviders.mock.calls.length;
    fireEvent.click(screen.getByTestId('removed'));
    await waitFor(() => expect(getProviders.mock.calls.length).toBeGreaterThan(calls));
  });

  it('invites an account without a connection to add a provider', async () => {
    getProviders.mockResolvedValue({ providers: [], model_counts: {} });
    open();
    expect(await screen.findByText('No provider connected yet')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    const [, inEmptyState] = screen.getAllByRole('button', { name: 'Add a provider' });
    fireEvent.click(inEmptyState!);
    await waitFor(() => expect(panel()).toBe('add:'));
  });

  it('says so when the page cannot be loaded, and tries again', async () => {
    getStoreModels.mockRejectedValue(new Error('down'));
    open();
    expect(await screen.findByText('The providers could not be loaded')).toBeTruthy();
    getStoreModels.mockResolvedValue([]);
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByRole('table')).toBeTruthy();
  });
});
