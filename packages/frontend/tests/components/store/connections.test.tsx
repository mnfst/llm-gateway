import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import { createSignal, type JSX } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getAgents: vi.fn(),
  getProviders: vi.fn(),
  getCustomProviders: vi.fn(),
  getPlaygroundAgent: vi.fn(),
  connectProvider: vi.fn(),
  disconnectConnection: vi.fn(),
  refreshConnectionModels: vi.fn(),
  renameConnection: vi.fn(),
  enableConnectionForAllKeys: vi.fn(),
  success: vi.fn(),
}));
vi.mock('../../../src/services/api.js', () => api);
vi.mock('../../../src/services/api/routing.js', () => api);
vi.mock('../../../src/services/api/playground.js', () => api);
vi.mock('../../../src/services/toast-store.js', () => ({ toast: { success: api.success } }));
vi.mock('../../../src/components/ProviderSelectContent.jsx', () => ({
  default: (props: any) => (
    <div data-testid="form">
      <span>
        {JSON.stringify([props.agentName, props.providerDeepLink, !!props.customProviderPrefill])}
      </span>
      <p>{`${props.providers.length} ${props.customProviders.length}`}</p>
      <p>{JSON.stringify(props.models)}</p>
      <button onClick={() => void props.onUpdate()}>connected</button>
      <button onClick={() => void props.onPollProviders()}>polled</button>
      <button onClick={props.onClose}>done</button>
    </div>
  ),
}));

vi.mock('../../../src/components/store/SignInAgain.jsx', () => ({
  signsIn: (c: Connection) => c.authType === 'subscription' && c.provider === 'openai',
  default: (props: any) => (
    <button
      onClick={props.onDone}
    >{`${props.agentName} signs in to ${props.connection.id}`}</button>
  ),
}));

import { getProviderCatalog } from '../../../src/services/api/provider-catalog';
import {
  loadProviderCatalog,
  resetProviderCatalog,
} from '../../../src/services/provider-catalog-store';
import { compatibleCatalog } from '../../helpers/provider-catalog';
import ConnectionBand from '../../../src/components/store/ConnectionBand';
import ConnectPanel from '../../../src/components/store/ConnectPanel';
import type { Connection } from '../../../src/services/connections';
import { usePanel } from '../../../src/services/panel';
import type { StoreData } from '../../../src/services/store-data';

const connection = (over: Partial<Connection> = {}): Connection => ({
  id: 'c1',
  provider: 'openai',
  name: 'OpenAI',
  label: 'Default',
  authType: 'api_key',
  logoId: 'openai',
  custom: false,
  active: true,
  modelCount: 2,
  activeModelCount: 2,
  newModelCount: 0,
  modelsFetchedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: null,
  ...over,
});
const usage = {
  connection_id: 'c1',
  auth_type: 'api_key' as const,
  attempts: 4,
  succeeded: 3,
  tokens: 1000,
  cost_usd: 2,
  last_used_at: '2026-01-01T00:00:00.000Z',
  last_success_at: null,
  last_refused_at: null,
};
const REFUSED = { ...usage, last_refused_at: '2026-01-01T00:00:00.000Z' };

function mount(ui: () => JSX.Element, address = '/models') {
  const history = createMemoryHistory();
  history.set({ value: address });
  render(() => (
    <MemoryRouter history={history}>
      <Route path="/models" component={ui} />
    </MemoryRouter>
  ));
  return history;
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset().mockResolvedValue({});
  api.getAgents.mockResolvedValue({ agents: [{ agent_name: 'hermes' }] });
  api.getProviders.mockResolvedValue([]);
  api.getCustomProviders.mockResolvedValue([]);
  api.getPlaygroundAgent.mockResolvedValue({ name: 'Playground' });
});

describe('ConnectionBand', () => {
  const handlers = {
    onRepair: vi.fn(),
    onChooseModels: vi.fn(),
    onChanged: vi.fn(),
    onRemove: vi.fn(),
    onClose: vi.fn(),
  };
  const show = (over: Partial<Connection> = {}, used: object | null = usage, loading = false) =>
    mount(() => (
      <ConnectionBand
        connection={connection(over)}
        usage={(used ?? undefined) as typeof usage | undefined}
        usageLoading={loading}
        {...handlers}
      />
    ));
  beforeEach(() => Object.values(handlers).forEach((handler) => handler.mockReset()));

  it('says the state and the usage, and links to the detail', () => {
    show();
    const band = screen.getByRole('region');
    const fact = (label: string) => within(band).getByText(label).nextElementSibling?.textContent;
    expect(fact('Connection name')).toBe('Default');
    expect(fact('Paid by')).toBe('Pay per use');
    expect(fact('Models')).toBe('2 models');
    expect(fact('List read')).toBeTruthy();
    expect(fact('Cost over 30 days')).toBe('$2.00');
    expect(fact('Attempts')).toBe('4');
    expect(fact('Succeeded')).toBe('75.0%');
    expect(screen.getByText('Details').getAttribute('href')).toBe('/models/connections/c1');
    click('Replace key');
    expect(handlers.onRepair).toHaveBeenCalled();
  });

  it.each([
    [{ custom: true, modelCount: 1 }, 'Edit'],
    [{ active: false }, 'Reconnect'],
    [{ authType: 'subscription' as const }, 'Sign in again'],
    [{ authType: 'local' as const }, 'Edit'],
  ])('names the repair of %o', (over, label) => {
    show(over, null);
    expect(screen.getByRole('button', { name: label })).toBeTruthy();
    expect(screen.getByText('Requests over 30 days').nextElementSibling?.textContent).toBe('None');
  });

  it('says how many models are in use, and opens the choice', () => {
    show({ modelCount: 9, activeModelCount: 3 });
    expect(screen.getByRole('region').textContent).toContain('3 of 9 models active');
    click('Choose models');
    expect(handlers.onChooseModels).toHaveBeenCalled();
  });

  it('counts the new models', () => {
    show({ modelCount: 9, activeModelCount: 3, newModelCount: 2 });
    expect(screen.getByRole('region').textContent).toContain('3 of 9 models active, 2 new');
  });

  it('puts the repair forward when the provider refused the key', () => {
    show({}, REFUSED);
    expect(screen.getByRole('status').textContent).toContain('Replace it');
    expect(screen.getByRole('button', { name: 'Replace key' }).className).toContain('btn--primary');
  });

  it('waits for the usage, and counts none without an attempt', () => {
    show({}, null, true);
    expect(screen.getByText('Reading…')).toBeTruthy();
    show({ modelsFetchedAt: null }, { ...usage, attempts: 0 });
    expect(screen.queryByText('Succeeded')).toBeNull();
    expect(screen.getAllByText('List read')).toHaveLength(1);
  });

  it('renames in place', async () => {
    show();
    click('Rename');
    const input = await screen.findByLabelText('Connection name');
    await waitFor(() => expect(document.activeElement).toBe(input));
    click('Save');
    expect(api.renameConnection).not.toHaveBeenCalled();
    click('Rename');
    click('Cancel');
    click('Rename');
    fireEvent.input(screen.getByLabelText('Connection name'), { target: { value: ' Work ' } });
    click('Save');
    await waitFor(() => expect(handlers.onChanged).toHaveBeenCalled());
    expect(api.renameConnection).toHaveBeenCalledWith('openai', 'Default', 'Work', 'api_key');
  });

  it('refreshes, and stays as it is when that fails', async () => {
    api.refreshConnectionModels.mockRejectedValueOnce(new Error('down'));
    show();
    click('Refresh models');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Refresh models' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
    expect(handlers.onChanged).not.toHaveBeenCalled();
    click('Refresh models');
    await waitFor(() => expect(handlers.onChanged).toHaveBeenCalled());
  });

  it('offers no refresh where the catalog fills the list', async () => {
    resetProviderCatalog();
    vi.mocked(getProviderCatalog).mockResolvedValueOnce(compatibleCatalog());
    await loadProviderCatalog();
    show({ provider: 'acme', logoId: 'acme', name: 'Acme AI' });
    expect(screen.getByRole('button', { name: 'Choose models' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Refresh models' })).toBeNull();
    resetProviderCatalog();
  });

  it('hands the removal to its panel', async () => {
    show();
    click('Remove');
    expect(handlers.onRemove).toHaveBeenCalled();
    click('Close OpenAI');
    expect(handlers.onClose).toHaveBeenCalled();
  });
});

describe('ConnectPanel', () => {
  const onChanged = vi.fn();
  const [connections, setConnections] = createSignal<Connection[]>([]);
  const show = (address: string) =>
    mount(() => {
      const panel = usePanel();
      const store = {
        all: () => [
          {
            name: 'GPT-4o',
            offers: [{ auth_type: 'api_key', provider: 'openai', model: 'gpt:4' }],
          },
        ],
        connections,
        selfHosted: () => true,
        reload: onChanged,
      } as unknown as StoreData;
      return <ConnectPanel panel={panel} store={store} />;
    }, address);
  beforeEach(() => {
    onChanged.mockReset();
    setConnections([connection()]);
  });

  it('goes from the list of providers to the form of one, and back', async () => {
    const history = show('/models?panel=add');
    const ways = await screen.findByRole('list', { name: 'How to connect' });
    expect(
      within(ways)
        .getAllByRole('button')
        .map((way) => way.querySelector('strong')!.textContent),
    ).toEqual(['API key', 'Custom provider', 'Local', 'Subscription']);
    click(/API key/);
    expect(await screen.findByRole('heading', { name: 'Connect with an API key' })).toBeTruthy();
    fireEvent.input(await screen.findByLabelText('Search a provider'), {
      target: { value: 'openai' },
    });
    const paid = await screen.findByRole('group', { name: 'Providers' });
    expect(paid.textContent).toContain('1 connected');
    fireEvent.click(within(paid).getByRole('button', { name: /OpenAI/ }));
    expect((await screen.findByTestId('form')).textContent).toContain(
      '["hermes",{"authType":"api_key","providerId":"openai"},false]',
    );
    expect(screen.getByRole('heading', { name: 'Connect OpenAI' })).toBeTruthy();
    click(/Back/);
    await waitFor(() => expect(history.get()).toBe('/models?panel=add:api_key'));
    fireEvent.input(await screen.findByLabelText('Search a provider'), {
      target: { value: 'zzz' },
    });
    expect(screen.getByText('No provider with this name.')).toBeTruthy();
  });

  it('offers a provider only the catalog knows, and connects it like any other', async () => {
    resetProviderCatalog();
    vi.mocked(getProviderCatalog).mockResolvedValueOnce(compatibleCatalog());
    const history = show('/models?panel=add:api_key');
    const paid = await screen.findByRole('group', { name: 'Providers' });
    fireEvent.click(within(paid).getByRole('button', { name: /Acme AI/ }));
    await waitFor(() => expect(history.get()).toBe('/models?panel=connect:api_key:acme'));
    expect(await screen.findByRole('heading', { name: 'Connect Acme AI' })).toBeTruthy();
    resetProviderCatalog();
  });

  it('says so while the providers load, and offers to retry when they cannot be read', async () => {
    resetProviderCatalog();
    vi.mocked(getProviderCatalog).mockRejectedValueOnce(new Error('down'));
    show('/models?panel=add:api_key');
    expect(await screen.findByText('Loading the providers…')).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded');
    expect(screen.queryByText('No provider with this name.')).toBeNull();
    click('Retry');
    expect(await screen.findByRole('group', { name: 'Providers' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opens on the providers of the way a link names, and offers no local server on a cloud install', async () => {
    show('/models?panel=add:local');
    expect(await screen.findByRole('heading', { name: 'Connect a local server' })).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'How to connect' })).toBeNull();
  });

  it('closes on Escape', async () => {
    const history = show('/models?panel=add');
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(history.get()).toBe('/models'));
  });

  it('gives a new connection to every key', async () => {
    const history = show('/models?panel=connect:api_key:openai');
    await screen.findByTestId('form');
    api.getProviders.mockResolvedValue([{ id: 'new', is_active: true }]);
    fireEvent.click(screen.getByText('connected'));
    await waitFor(() => expect(history.get()).toBe('/models?panel=connected:new'));
    expect(onChanged).toHaveBeenCalled();
    expect(api.enableConnectionForAllKeys).toHaveBeenCalledWith('new');
  });

  it('says every model is on once connected, and links to where they are managed', async () => {
    setConnections([connection({ id: 'new', modelCount: 7 })]);
    show('/models?panel=connected:new');
    expect(await screen.findByRole('heading', { name: 'OpenAI is connected' })).toBeTruthy();
    expect(screen.getByText(/All its models are on \(7\)\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Manage its models' }).getAttribute('href')).toBe(
      '/models?connection=new',
    );
  });

  it('closes on Done, also before the new connection is listed', async () => {
    const history = show('/models?panel=connected:unlisted');
    expect(await screen.findByRole('heading', { name: 'Your provider is connected' })).toBeTruthy();
    expect(screen.getByText(/All its models are on\./)).toBeTruthy();
    click('Done');
    await waitFor(() => expect(history.get()).toBe('/models'));
  });

  it('gets one model: only that one is asked for, and the others come next', async () => {
    const history = show('/models?panel=get:api_key:openai:gpt:4');
    expect(await screen.findByRole('heading', { name: 'Get GPT-4o' })).toBeTruthy();
    const form = await screen.findByTestId('form');
    expect(form.textContent).toContain(
      '{"authType":"api_key","providerId":"openai","model":"gpt:4"}',
    );
    expect(form.textContent).toContain('["gpt:4"]');
    expect(screen.getByText(/does not list this model/)).toBeTruthy();
    api.getProviders.mockResolvedValue([{ id: 'new', is_active: true }]);
    // A key form asks to close, then says what changed.
    click('done');
    click('connected');
    await waitFor(() => expect(history.get()).toBe('/models?panel=models:new:gpt:4'));
  });

  it('gets a model the store does not name, from a provider not connected yet', async () => {
    setConnections([]);
    show('/models?panel=get:api_key:openai:other');
    expect(await screen.findByRole('heading', { name: 'Get other' })).toBeTruthy();
    expect(screen.getByText(/Connect OpenAI to use it/)).toBeTruthy();
  });

  it('closes after a change that adds no connection', async () => {
    const history = show('/models?panel=connect:api_key:openai');
    await screen.findByTestId('form');
    click('polled');
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(screen.getByTestId('form')).toBeTruthy();
    click('done');
    click('connected');
    await waitFor(() => expect(history.get()).toBe('/models'));
  });

  it('stays on the view the person opened while it was connecting', async () => {
    let answer!: (value: unknown) => void;
    const history = show('/models?panel=connect:api_key:openai');
    await screen.findByTestId('form');
    api.enableConnectionForAllKeys.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    api.getProviders.mockResolvedValue([{ id: 'new', is_active: true }]);
    click('connected');
    await waitFor(() => expect(api.enableConnectionForAllKeys).toHaveBeenCalled());
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    answer({});
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(history.get()).toBe('/models');
  });

  it('connects a custom provider for an account without a key, then closes', async () => {
    api.getAgents.mockResolvedValue({ agents: [] });
    const history = show('/models?panel=add');
    fireEvent.click(await screen.findByRole('button', { name: /Custom provider/ }));
    expect((await screen.findByTestId('form')).textContent).toContain('["Playground",null,true]');
    fireEvent.click(screen.getByText('connected'));
    await waitFor(() => expect(history.get()).toBe('/models'));
  });

  it('names the custom provider it edits', async () => {
    setConnections([connection({ provider: 'custom:1', name: 'Mine', custom: true })]);
    show('/models?panel=connect:api_key:custom:1');
    expect(await screen.findByRole('heading', { name: 'Edit Mine' })).toBeTruthy();
    expect((await screen.findByTestId('form')).textContent).toContain('custom:1');
    click('done');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Mine' })).toBeNull());
  });

  it('offers to read the form again after a failure', async () => {
    api.getAgents.mockRejectedValueOnce(new Error('down'));
    show('/models?panel=connect:api_key:openai');
    fireEvent.click(await screen.findByText('Retry'));
    expect(await screen.findByTestId('form')).toBeTruthy();
  });

  it('replaces a key without touching which keys use the connection', async () => {
    const history = show('/models?panel=key:c1');
    const input = await screen.findByLabelText('New OpenAI API key');
    click('Replace key');
    expect(screen.getByRole('alert').textContent).toBe('API key is required');
    fireEvent.input(input, { target: { value: `sk-${'a'.repeat(60)}` } });

    api.connectProvider.mockRejectedValueOnce(new Error('refused'));
    click('Replace key');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Replace key' })).toBeTruthy());

    api.refreshConnectionModels.mockRejectedValueOnce(new Error('401'));
    click('Replace key');
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('did not list its models'),
    );
    click('Replace key');
    await waitFor(() => expect(history.get()).toBe('/models'));
    expect(onChanged).toHaveBeenCalled();
    expect(api.connectProvider).toHaveBeenLastCalledWith('Playground', {
      provider: 'openai',
      authType: 'api_key',
      label: 'Default',
      apiKey: `sk-${'a'.repeat(60)}`,
    });
  });

  it('signs in again to a subscription, then closes', async () => {
    setConnections([connection({ authType: 'subscription' })]);
    const history = show('/models?panel=key:c1');
    fireEvent.click(await screen.findByText('Playground signs in to c1'));
    expect(screen.getByRole('dialog', { name: 'Sign in again to OpenAI' })).toBeTruthy();
    await waitFor(() => expect(history.get()).toBe('/models'));
    expect(onChanged).toHaveBeenCalled();
  });

  it('asks a subscription without a sign-in for its key', async () => {
    setConnections([connection({ authType: 'subscription', provider: 'zai', name: 'Z.ai' })]);
    show('/models?panel=key:c1');
    const input = await screen.findByLabelText('New Z.ai API key');
    expect(input.getAttribute('placeholder')).toBe('Paste your Z.ai API key');
    click('Replace key');
    expect(screen.getByRole('alert').textContent).toBe('Token is required');
  });

  it('asks a provider it does not know for any key', async () => {
    setConnections([connection({ provider: 'gone', name: 'Gone' })]);
    show('/models?panel=key:c1');
    await screen.findByLabelText('New Gone API key');
    click('Replace key');
    expect(screen.getByRole('alert').textContent).toBe('API key is required');
  });
});
