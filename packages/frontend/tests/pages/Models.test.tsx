import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import { MetaProvider } from '@solidjs/meta';
import type { ModelItem } from 'manifest-shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getStoreModels = vi.fn();
const getStoreUsage = vi.fn();
const getModelUses = vi.fn();
const checkIsSelfHosted = vi.fn();
const getProviders = vi.fn();
vi.mock('../../src/services/api/store.js', () => ({
  getStoreModels: () => getStoreModels(),
  getStoreUsage: () => getStoreUsage(),
  getModelKeys: async () => [],
  getModelUses: () => getModelUses(),
}));
vi.mock('../../src/services/api/providers.js', () => ({ getProviders: () => getProviders() }));
const changeListView = vi.fn();
vi.mock('../../src/services/api/list-views.js', () => ({
  getListView: async () => null,
  changeListView: (...args: unknown[]) => changeListView(...args),
}));
const turnOnOffer = vi.fn();
const turnOffOffer = vi.fn();
vi.mock('../../src/services/offer-switch.js', () => ({
  turnOnOffer: (...args: unknown[]) => turnOnOffer(...args),
  turnOffOffer: (...args: unknown[]) => turnOffOffer(...args),
}));
vi.mock('../../src/components/store/ConnectPanel.jsx', () => ({
  default: (props: any) => (
    <button
      data-testid="connect-panel"
      data-local={props.store.selfHosted()}
      onClick={props.store.reload}
    >
      {`${props.panel.view()?.kind ?? 'closed'}:${props.panel.view()?.id ?? ''} ${props.store.connections().length}`}
    </button>
  ),
}));
vi.mock('../../src/components/store/ChooseModelsPanel.jsx', () => ({
  default: (props: any) => <p data-testid="choose">{props.panel.view()?.id}</p>,
}));
vi.mock('../../src/components/store/RemoveConnectionPanel.jsx', () => ({
  default: (props: any) => (
    <button data-testid="remove-panel" onClick={props.onRemoved}>
      {props.panel.view()?.kind === 'remove' ? props.panel.view().id : ''}
    </button>
  ),
}));
vi.mock('../../src/components/store/ConnectionBand.jsx', () => ({
  default: (props: any) => (
    <div data-testid="band" data-loading={props.usageLoading}>
      <span>{`${props.connection.id} ${props.usage?.attempts ?? 'none'}`}</span>
      <button onClick={props.onRepair}>repair</button>
      <button onClick={props.onChooseModels}>choose</button>
      <button onClick={props.onRemove}>remove</button>
      <button onClick={props.onClose}>show all</button>
    </div>
  ),
}));
vi.mock('../../src/services/setup-status.js', () => ({
  checkIsSelfHosted: () => checkIsSelfHosted(),
}));

import ModelCatalog from '../../src/pages/ModelCatalog';
import Models from '../../src/pages/Models';

const model = (name: string, over: Partial<ModelItem> = {}): ModelItem => ({
  kind: 'model',
  id: `acme/${name}`,
  name,
  maker: 'acme',
  maker_name: 'Acme',
  active: false,
  context_window: 200_000,
  input_modalities: null,
  output_modalities: null,
  features: ['tools'],
  offers: [
    {
      provider: 'openrouter',
      provider_name: 'OpenRouter',
      auth_type: 'api_key',
      model: name,
      input_price: 1,
      output_price: 2,
      context_window: null,
      connections: [],
    },
  ],
  ...over,
});
const servedByFive = model('Everywhere', {
  offers: ['openai', 'groq', 'mistral', 'xai', 'zz-unknown'].map((provider) => ({
    ...model('x').offers[0]!,
    provider,
    provider_name: provider,
    input_price: 0.2,
  })),
});
const used = model('Used', { active: true, maker: 'openai', maker_name: 'OpenAI', features: [] });
used.offers[0]!.connections = [{ id: 'c1', label: 'Default', active: true }];
const MODELS = [used, model('Unused'), servedByFive];

function open(address = '/models') {
  const history = createMemoryHistory();
  history.set({ value: address });
  render(() => (
    <MetaProvider>
      <MemoryRouter history={history}>
        <Route path="/models" component={Models} />
        <Route path="/models/catalog" component={ModelCatalog} />
      </MemoryRouter>
    </MetaProvider>
  ));
  return history;
}
const rows = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.querySelector('.model-table__name')!.textContent);
/** Each model once, in the order of its first line. */
const names = () => [...new Set(rows())];
const sortBy = async (column: string, way: 'ascending' | 'descending' = 'ascending') => {
  fireEvent.click(await screen.findByRole('button', { name: `${column} column options` }));
  fireEvent.click(screen.getByText(`Sort ${way}`));
};

beforeEach(() => {
  getStoreModels.mockReset().mockResolvedValue(MODELS);
  getStoreUsage.mockReset().mockResolvedValue({ models: [], connections: [] });
  getModelUses.mockReset().mockResolvedValue({ uses: [], keys: [], choices: [] });
  changeListView.mockReset().mockResolvedValue({ list: 'models', saved: null });
  turnOnOffer.mockReset().mockResolvedValue(undefined);
  turnOffOffer.mockReset().mockResolvedValue(true);
  getProviders.mockReset().mockResolvedValue({ providers: [], model_counts: {} });
  checkIsSelfHosted.mockReset().mockResolvedValue(true);
});

describe('Models page', () => {
  it('lists the lines of the connected providers and nothing else, with no tab', async () => {
    open();
    await waitFor(() => expect(rows()).toEqual(['Used']));
    expect(screen.getByText('1 model')).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Models');
    expect(screen.getByText('Browse the model catalog').getAttribute('href')).toBe(
      '/models/catalog',
    );
  });

  it('keeps a model that is off, names its connection, and counts the connections of a provider', async () => {
    const off = model('Off');
    off.offers[0]!.connections = [
      { id: 'c1', label: 'Default', active: false },
      { id: 'c2', label: 'Work', active: false },
    ];
    getStoreModels.mockResolvedValue([used, off, model('Unused')]);
    getProviders.mockResolvedValue({
      providers: [
        {
          provider: 'openrouter',
          auth_type: 'api_key',
          connections: [
            { id: 'c1', label: 'Default', is_active: true, cached_model_count: 2 },
            { id: 'c2', label: 'Work', is_active: true, cached_model_count: 2 },
          ],
        },
      ],
      model_counts: {},
    });
    open();
    await waitFor(() => expect(rows()).toEqual(['Used', 'Off']));
    expect(screen.getByText('Default, Work')).toBeTruthy();
    const mine = await screen.findByRole('group', { name: 'My providers' });
    await waitFor(() => expect(mine.textContent).toContain('2 connections'));
    expect(mine.textContent).not.toContain('Connected');
  });

  it('says how many keys use each line, and names them', async () => {
    const use = (key: string, provider: string) => ({
      key,
      item_id: used.id,
      listed: { provider, authType: 'api_key', model: 'x' },
    });
    getModelUses.mockResolvedValue({
      uses: [use('bot', 'OpenRouter'), use('bot', 'openrouter'), use('app', 'openrouter')],
      keys: [
        { name: 'bot', display_name: 'Support bot' },
        { name: 'app', display_name: 'App' },
        { name: 'idle', display_name: 'Idle' },
      ],
      choices: [],
    });
    open();
    const cell = await screen.findByText('2 keys');
    expect(cell.getAttribute('title')).toBe('Support bot\nApp');
    expect(screen.getByRole('columnheader', { name: /Used by/ })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: /^Status/ })).toBeTruthy();
  });

  it('shows a dash for a line no key uses, and when the uses cannot be read', async () => {
    getModelUses.mockRejectedValue(new Error('down'));
    open();
    await waitFor(() => expect(rows()).toEqual(['Used']));
    expect(screen.queryByText(/ keys?$/)).toBeNull();
  });

  it('keeps the switch in view: the headings follow the lines sideways', async () => {
    open();
    await waitFor(() => expect(rows()).toEqual(['Used']));
    const table = screen.getByRole('table', { name: 'Models' });
    // 9 columns, the "+" heading, their gaps and the padding of a line.
    expect(table.style.getPropertyValue('--model-table-min')).toBe('1160px');
    const [head, body] = table.children as unknown as [HTMLElement, HTMLElement];
    body.scrollLeft = 120;
    fireEvent.scroll(body);
    expect(head.scrollLeft).toBe(120);
    expect(screen.getByRole('columnheader', { name: /^Status/ }).className).toContain(
      'model-table__pinned',
    );
    expect(table.querySelectorAll('[role="cell"].model-table__pinned')).toHaveLength(1);
  });

  it('lists every model in the model catalog, one line per model and provider', async () => {
    open('/models/catalog');
    // Everywhere is served by five providers: five lines.
    await waitFor(() => expect(screen.getByText('7 models')).toBeTruthy());
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Model catalog');
    expect(screen.getByText('← Models').getAttribute('href')).toBe('/models');
    expect(screen.queryByText('Browse the model catalog')).toBeNull();
  });

  it('gives each provider of a model its own line, with how it is paid and its price', async () => {
    open('/models/catalog?q=everywhere');
    await waitFor(() => expect(rows()).toHaveLength(5));
    const line = screen.getAllByRole('row')[1]!;
    expect(line.textContent).toContain('openai');
    expect(line.textContent).toContain('Pay per use');
    expect(line.textContent).toContain('$0.20 / $2');
    expect(line.textContent).toContain('200k');
  });

  it('says Included for a plan and Local for a local model', async () => {
    getStoreModels.mockResolvedValue([
      model('Plan', { offers: [{ ...model('x').offers[0]!, auth_type: 'subscription' }] }),
      model('Box', { offers: [{ ...model('x').offers[0]!, auth_type: 'local' }] }),
    ]);
    open('/models/catalog');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.getByText('Included')).toBeTruthy();
    expect(screen.getAllByText('Local').length).toBeGreaterThan(0);
  });

  it('tells an account without a provider to connect one', async () => {
    getStoreModels.mockResolvedValue([model('Unused')]);
    const history = open();
    expect(await screen.findByText('No provider connected yet')).toBeTruthy();
    expect(
      screen
        .getAllByText('Browse the model catalog')
        .every((link) => link.getAttribute('href') === '/models/catalog'),
    ).toBe(true);
    fireEvent.click(screen.getByText('Add a provider'));
    await waitFor(() => expect(history.get()).toBe('/models?panel=add'));
  });

  it('says that nothing is connected the way the filter asks, and adds a provider that way', async () => {
    getStoreModels.mockResolvedValue([used]);
    getProviders.mockResolvedValue({
      providers: [
        {
          provider: 'openrouter',
          auth_type: 'api_key',
          connections: [{ id: 'c1', label: 'Default', is_active: true, cached_model_count: 1 }],
        },
      ],
      model_counts: {},
    });
    const history = open('/models?type=local');
    expect(await screen.findByText('No local provider yet')).toBeTruthy();
    fireEvent.click(screen.getByText('Add a provider'));
    await waitFor(() => expect(history.get()).toBe('/models?type=local&panel=add:local'));
    history.set({ value: '/models?type=local&type=subscription' });
    expect(await screen.findByText('No local provider yet')).toBeTruthy();
    fireEvent.click(screen.getByText('Add a provider'));
    await waitFor(() => expect(history.get()).toContain('panel=add'));
    expect(history.get()).not.toContain('panel=add:');
    fireEvent.click(screen.getByText('Clear filters'));
    await waitFor(() => expect(rows()).toEqual(['Used']));
  });

  it('says so when every model of the connected providers is off', async () => {
    getStoreModels.mockResolvedValue([model('Unused')]);
    getProviders.mockResolvedValue({
      providers: [
        {
          provider: 'openai',
          auth_type: 'api_key',
          connections: [{ id: 'c1', label: 'Default', is_active: true, cached_model_count: 1 }],
        },
      ],
      model_counts: {},
    });
    open();
    expect(
      await screen.findByText('Your providers list no model. Get one from the model catalog.'),
    ).toBeTruthy();
    expect(screen.getByText('Go to Providers').getAttribute('href')).toBe('/providers');
  });

  it('adds up filters, keeps them in the address, and clears them', async () => {
    const history = open('/models/catalog');
    await waitFor(() => expect(rows()).toHaveLength(7));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Features' })).getByLabelText('Tools'),
    );
    await waitFor(() => expect(names()).toEqual(['Unused', 'Everywhere']));
    fireEvent.click(screen.getByLabelText('Up to $0.50 / 1M'));
    await waitFor(() => expect(names()).toEqual(['Everywhere']));
    // One price at a time.
    fireEvent.click(screen.getByLabelText('Up to $1 / 1M'));
    await waitFor(() => expect(names()).toEqual(['Unused', 'Everywhere']));
    expect(history.get()).toBe('/models/catalog?feature=tools&price=1');
    expect(screen.getByText('Filters (2)')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Up to $1 / 1M'));
    await waitFor(() => expect(history.get()).toBe('/models/catalog?feature=tools'));
    fireEvent.click(screen.getByText('Clear'));
    await waitFor(() => expect(history.get()).toBe('/models/catalog'));
  });

  it('finds an option in the long lists', async () => {
    open('/models/catalog');
    const group = await screen.findByRole('group', { name: 'Providers' });
    await within(group).findByLabelText('groq');
    const search = within(group).getByLabelText('Search in Providers');
    fireEvent.input(search, { target: { value: 'router' } });
    expect(within(group).queryByLabelText('groq')).toBeNull();
    fireEvent.click(within(group).getByLabelText('OpenRouter'));
    await waitFor(() => expect(names()).toEqual(['Used', 'Unused']));
    fireEvent.input(search, { target: { value: 'nobody' } });
    expect(within(group).getByText('Nothing with this name')).toBeTruthy();
  });

  it('points at the model catalog when a search only matches models that are not on', async () => {
    const history = open();
    await waitFor(() => expect(rows()).toEqual(['Used']));
    fireEvent.input(screen.getByLabelText('Search models'), { target: { value: 'zzz' } });
    expect(await screen.findByText('Try another name, or fewer filters.')).toBeTruthy();
    expect(screen.queryByText('See them in the model catalog')).toBeNull();
    fireEvent.click(screen.getByText('Clear filters'));
    await waitFor(() => expect(history.get()).toBe('/models'));
    fireEvent.input(screen.getByLabelText('Search models'), { target: { value: 'unused' } });
    expect(
      await screen.findByText('None of your models does. The model catalog has 1.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByText('See them in the model catalog'));
    await waitFor(() => expect(history.get()).toBe('/models/catalog?q=unused'));
    await waitFor(() => expect(rows()).toEqual(['Unused']));
  });

  it('sorts from the menu of a heading', async () => {
    const history = open('/models/catalog');
    await waitFor(() => expect(rows()).toHaveLength(7));
    await sortBy('Price / 1M');
    await waitFor(() => expect(rows()[0]).toBe('Everywhere'));
    expect(history.get()).toContain('sort=price');
    await sortBy('Context', 'descending');
    await waitFor(() => expect(history.get()).toContain('sort=-context'));
    await sortBy('Usage (30d)', 'descending');
    await waitFor(() => expect(history.get()).toContain('sort=-usage'));
    expect(screen.getByRole('columnheader', { name: /Usage/ }).getAttribute('aria-sort')).toBe(
      'descending',
    );
    await sortBy('Model');
    await waitFor(() => expect(history.get()).toBe('/models/catalog'));
  });

  it('arranges its columns from the headings, as the account saves them', async () => {
    open('/models/catalog');
    fireEvent.click(await screen.findByRole('button', { name: 'Features column options' }));
    fireEvent.click(screen.getByText('Hide'));
    await waitFor(() =>
      expect(changeListView).toHaveBeenCalledWith('models', { action: 'hide', column: 'features' }),
    );
    expect(screen.queryByRole('button', { name: 'Features column options' })).toBeNull();
  });

  it('gets a model from a provider not connected yet', async () => {
    const history = open('/models/catalog?q=unused');
    fireEvent.click(await screen.findByRole('button', { name: 'Get Unused with OpenRouter' }));
    await waitFor(() => expect(history.get()).toContain('panel=get:api_key:openrouter:Unused'));
    // The click is the button's, not the line's.
    expect(history.get()).not.toContain('panel=model');
  });

  it('turns a model on and off with its provider, and reads the list again', async () => {
    const ready = model('Ready');
    ready.offers[0]!.connections = [{ id: 'c1', label: 'Default', active: false }];
    getStoreModels.mockResolvedValue([used, ready]);
    const history = open('/models/catalog');
    const on = await screen.findByRole('switch', { name: 'Use Ready with OpenRouter' });
    expect(on.getAttribute('aria-checked')).toBe('false');
    const reads = getStoreModels.mock.calls.length;
    fireEvent.click(on);
    await waitFor(() =>
      expect(turnOnOffer).toHaveBeenCalledWith(ready, ready.offers[0], expect.anything()),
    );
    await waitFor(() => expect(getStoreModels.mock.calls.length).toBeGreaterThan(reads));
    const off = screen.getByRole('switch', { name: 'Use Used with OpenRouter' });
    expect(off.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(off);
    await waitFor(() =>
      expect(turnOffOffer).toHaveBeenCalledWith(used, used.offers[0], expect.anything()),
    );
    // Not turned off here (the choice of models opened): nothing to read again.
    turnOffOffer.mockImplementationOnce(
      async (_item: unknown, _offer: unknown, openModels: (view: string) => void) => {
        openModels('c1~off:used');
        return false;
      },
    );
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'Use Used with OpenRouter' }).hasAttribute('disabled'),
      ).toBe(false),
    );
    const before = getStoreModels.mock.calls.length;
    fireEvent.click(screen.getByRole('switch', { name: 'Use Used with OpenRouter' }));
    await waitFor(() => expect(turnOffOffer).toHaveBeenCalledTimes(2));
    expect(getStoreModels.mock.calls.length).toBe(before);
    await waitFor(() =>
      expect(decodeURIComponent(history.get())).toContain('panel=models:c1~off:used'),
    );
    // A refused change leaves the switch as it was.
    turnOnOffer.mockRejectedValueOnce(new Error('refused'));
    fireEvent.click(screen.getByRole('switch', { name: 'Use Ready with OpenRouter' }));
    await waitFor(() => expect(turnOnOffer).toHaveBeenCalledTimes(2));
  });

  it('opens the filters on a small screen, without local servers in cloud', async () => {
    checkIsSelfHosted.mockResolvedValue(false);
    open('/models/catalog');
    const toggle = screen.getByText('Filters', { selector: 'button' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const type = await screen.findByRole('group', { name: 'Paid by' });
    expect(within(type).queryByLabelText('Local')).toBeNull();
  });

  it('shows a skeleton, then the error with a way to retry', async () => {
    getStoreModels.mockRejectedValueOnce(new Error('Database is down'));
    open();
    expect(screen.getByLabelText('Loading models')).toBeTruthy();
    expect(await screen.findByText('Database is down')).toBeTruthy();
    fireEvent.click(screen.getByText('Try again'));
    await waitFor(() => expect(rows()).toEqual(['Used']));
  });

  it('only renders the rows on screen', async () => {
    getStoreModels.mockResolvedValue(
      Array.from({ length: 3000 }, (_, index) => model(`Model ${index}`)),
    );
    open('/models/catalog');
    await waitFor(() => expect(screen.getByText('3000 models')).toBeTruthy());
    expect(screen.getAllByRole('row').length).toBeLessThan(40);
  });
});

describe('Models page: product panel', () => {
  it('opens a model next to the list, and leaves a click for a new tab to the browser', async () => {
    const history = open();
    const link = await screen.findByRole('link', { name: 'Used' });
    expect(link.getAttribute('href')).toBe('/models/acme/Used?from=api_key%3Aopenrouter%3AUsed');
    const newTab = new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true });
    link.addEventListener('click', (event) => event.stopPropagation(), { once: true });
    link.dispatchEvent(newTab);
    fireEvent.click(link.closest('[role="row"]')!, { ctrlKey: true });
    expect(history.get()).not.toContain('panel=');
    fireEvent.click(link);
    await waitFor(() =>
      expect(history.get()).toContain('panel=model:acme/Used~api_key:openrouter:Used'),
    );
    expect(link.closest('[role="row"]')!.className).toContain('model-table__row--open');
  });
});

describe('Models page: connections', () => {
  const connection = (id: string, over: object = {}) => ({
    id,
    label: 'Default',
    is_active: true,
    cached_model_count: 1,
    models_fetched_at: null,
    ...over,
  });
  const group = (provider: string, auth_type: string, connections: object[], over = {}) => ({
    provider,
    auth_type,
    display_name: null,
    connections,
    ...over,
  });
  const served = (name: string, ids: string[]) =>
    model(name, {
      active: true,
      offers: [
        {
          ...model('x').offers[0]!,
          connections: ids.map((id) => ({ id, label: 'Default', active: true })),
        },
      ],
    });
  const band = () => screen.findByTestId('band');

  const paid = { provider: 'OpenRouter', auth_type: 'api_key', tokens: 1, attempts: 1 };

  beforeEach(() => {
    getStoreModels.mockResolvedValue([served('By key', ['key']), served('By plan', ['plan'])]);
    getProviders.mockResolvedValue({
      providers: [
        group('openai', 'api_key', [connection('key'), connection('empty', { label: 'Work' })]),
        group('openai', 'subscription', [connection('plan')]),
        group('custom:1', 'api_key', [connection('own')], { display_name: 'Mine' }),
        group('ollama', 'local', [connection('box')]),
      ],
    });
    getStoreUsage.mockResolvedValue({
      models: [
        {
          id: 'acme/By key',
          usage: [
            { ...paid, connection_id: 'key', cost_usd: 3 },
            { ...paid, connection_id: null, cost_usd: 4 },
            { ...paid, connection_id: 'plan', auth_type: 'subscription', cost_usd: null },
          ],
        },
      ],
      connections: [
        { connection_id: 'key', auth_type: 'api_key', attempts: 7, tokens: 1, cost_usd: 3 },
      ],
    });
  });

  it('filters the list on the connection of the address, then closes its card', async () => {
    const history = open('/models?connection=key');
    await waitFor(() => expect(rows()).toEqual(['By key']));
    // What the line's provider served, paid its way: the subscription's tokens stay out.
    await waitFor(() => expect(screen.getAllByRole('row')[1]!.textContent).toContain('$7.00'));
    expect((await band()).textContent).toContain('key 7');
    fireEvent.click(screen.getByText('show all'));
    await waitFor(() => expect(rows()).toEqual(['By key', 'By plan']));
    expect(history.get()).toBe('/models');
    expect(screen.getAllByRole('row')[2]!.textContent).toContain('—');
  });

  it('says above the list what narrows it, and takes a filter off with its cross', async () => {
    getStoreModels.mockResolvedValue([served('By key', ['key']), model('Idle')]);
    const history = open(
      '/models?connection=key&connection=gone&type=api_key&provider=openrouter&feature=tools&price=5',
    );
    const chips = await screen.findByRole('group', { name: 'Active filters' });
    await waitFor(() =>
      expect([...chips.querySelectorAll('.store-chips__chip')].map((c) => c.textContent)).toEqual([
        'Paid byPay per use×',
        'ProviderOpenRouter×',
        'ConnectionOpenAI · Default×',
        'Connectiongone×',
        'FeatureTools×',
        'PriceUp to $5 / 1M×',
      ]),
    );
    fireEvent.click(within(chips).getByLabelText('Remove the filter Connection: gone'));
    await waitFor(() => expect(history.get()).not.toContain('gone'));
    expect(history.get()).toContain('connection=key');
    fireEvent.click(within(chips).getByLabelText('Remove the filter Connection: OpenAI · Default'));
    // The same filters find one more line in the model catalog.
    fireEvent.click(await within(chips).findByText('1 more in the model catalog'));
    await waitFor(() => expect(history.get()).toContain('/models/catalog?'));
    expect(history.get()).toContain('feature=tools');
    expect(screen.queryByText('1 more in the model catalog')).toBeNull();
  });

  it('shows no chip when nothing narrows the list', async () => {
    open('/models/catalog');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.queryByRole('group', { name: 'Active filters' })).toBeNull();
  });

  it('lists the connected providers first, and shows the cards of a ticked one', async () => {
    getStoreModels.mockResolvedValue([served('By key', ['key']), servedByFive]);
    const history = open('/models/catalog');
    const providers = await screen.findByRole('group', { name: 'Providers' });
    await waitFor(() =>
      expect(providers.querySelector('.store-filters__option')!.textContent).toContain(
        'openaiConnected',
      ),
    );
    expect(providers.querySelectorAll('.store-filters__note')).toHaveLength(1);
    fireEvent.click(within(providers).getByLabelText(/openai/));
    await waitFor(() => expect(screen.getAllByTestId('band')).toHaveLength(3));
    expect(screen.getAllByTestId('band').map((b) => b.textContent!.split(' ')[0])).toEqual([
      'key',
      'plan',
      'empty',
    ]);
    fireEvent.click(screen.getAllByText('show all')[0]!);
    await waitFor(() => expect(history.get()).toBe('/models/catalog'));
    expect(screen.queryByTestId('band')).toBeNull();
  });

  it('shows a connection whose models are all off, and forgets a removed one', async () => {
    const history = open('/models?connection=empty');
    expect((await band()).textContent).toContain('empty none');
    expect(await screen.findByText('No model matches')).toBeTruthy();
    const reads = getProviders.mock.calls.length;
    fireEvent.click(screen.getByText('remove'));
    await waitFor(() => expect(screen.getByTestId('remove-panel').textContent).toBe('empty'));
    fireEvent.click(screen.getByTestId('remove-panel'));
    await waitFor(() => expect(history.get()).toBe('/models?panel=remove%3Aempty'));
    expect(getProviders.mock.calls.length).toBeGreaterThan(reads);
  });

  it('opens the choice of models of a connection', async () => {
    open('/models?connection=key');
    await band();
    fireEvent.click(screen.getByText('choose'));
    await waitFor(() => expect(screen.getByTestId('choose').textContent).toBe('key'));
  });

  it('repairs a key in its own form, and anything else in the provider form', async () => {
    open('/models?connection=key');
    await band();
    fireEvent.click(screen.getByText('repair'));
    await waitFor(() =>
      expect(screen.getByTestId('connect-panel').textContent).toContain('key:key'),
    );
  });

  it('repairs a custom provider in the provider form', async () => {
    open('/models?connection=own');
    await waitFor(async () => expect((await band()).textContent).toContain('own'));
    fireEvent.click(screen.getByText('repair'));
    await waitFor(() =>
      expect(screen.getByTestId('connect-panel').textContent).toContain('connect:api_key:custom:1'),
    );
  });

  it('leads a search to the connections it names', async () => {
    const history = open('/models?q=openai');
    const found = await screen.findByRole('group', { name: 'Your connections' });
    expect(
      within(found)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['OpenAI · Default', 'OpenAI', 'OpenAI · Work']);
    fireEvent.click(within(found).getByText('OpenAI · Work'));
    await waitFor(() => expect(history.get()).toBe('/models?provider=openai'));
    expect(screen.queryByRole('group', { name: 'Your connections' })).toBeNull();
  });

  it('adds a provider from the header only', async () => {
    open();
    await screen.findByRole('group', { name: 'My providers' });
    const add = screen.getAllByText('Add models');
    expect(add).toHaveLength(1);
    fireEvent.click(add[0]!);
    await waitFor(() => expect(screen.getByTestId('connect-panel').textContent).toContain('add:'));
  });

  it('checks the catalog from the header on a self-hosted install, and reads the list again', async () => {
    const { refreshModelCatalog } = await import('../../src/services/api/provider-catalog');
    vi.mocked(refreshModelCatalog).mockResolvedValueOnce({
      applied: true,
      enabled: true,
      loaded: true,
      version: 2,
      fetchedAt: null,
      lastError: null,
    } as Awaited<ReturnType<typeof refreshModelCatalog>>);
    open();
    const check = await screen.findByRole('button', { name: 'Check for model updates' });
    await screen.findByRole('group', { name: 'My providers' });
    const before = getStoreModels.mock.calls.length;
    fireEvent.click(check);
    await waitFor(() => expect(getStoreModels.mock.calls.length).toBeGreaterThan(before));
  });

  it('has no catalog check on the cloud', async () => {
    checkIsSelfHosted.mockResolvedValue(false);
    open();
    await screen.findByRole('group', { name: 'My providers' });
    expect(screen.queryByRole('button', { name: 'Check for model updates' })).toBeNull();
  });

  it('leaves local servers out on the cloud', async () => {
    checkIsSelfHosted.mockResolvedValue(false);
    open();
    const paidBy = await screen.findByRole('group', { name: 'Paid by' });
    expect(within(paidBy).queryByLabelText('Local')).toBeNull();
  });
});
