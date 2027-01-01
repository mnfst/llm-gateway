import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import { MetaProvider } from '@solidjs/meta';
import type { ModelItem, ModelKey, StoreOffer } from 'manifest-shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getModelUses: vi.fn(async () => ({ uses: [], keys: [], choices: [] })),
  getStoreModels: vi.fn(),
  getStoreUsage: vi.fn(),
  getModelKeys: vi.fn(),
  changeModelSelection: vi.fn(),
  getProviders: vi.fn(),
  getAgentKey: vi.fn(),
  success: vi.fn(),
}));
vi.mock('../../../src/services/api/store.js', () => api);
vi.mock('../../../src/services/api/providers.js', () => ({ getProviders: api.getProviders }));
vi.mock('../../../src/services/api/agents.js', () => ({ getAgentKey: api.getAgentKey }));
vi.mock('../../../src/services/toast-store.js', () => ({ toast: { success: api.success } }));
vi.mock('../../../src/services/setup-status.js', () => ({ checkIsSelfHosted: async () => true }));
vi.mock('../../../src/components/store/ChooseModelsPanel.jsx', () => ({ default: () => null }));
vi.mock('../../../src/components/store/ModelUsage.jsx', () => ({
  default: (props: any) => (
    <div
      data-testid="usage"
      data-item={props.item.id}
      data-connection={props.connection()}
      data-keys={props.keys.length}
      data-offer={props.offer?.provider ?? ''}
      data-routes={props.keys.reduce((sum: number, key: any) => sum + key.routes.length, 0)}
    >
      <button onClick={props.onReplace}>replace</button>
      <button onClick={() => props.onConnection('c9')}>pick</button>
    </div>
  ),
}));
vi.mock('../../../src/components/store/ConnectPanel.jsx', () => ({
  default: (props: any) => (
    <button
      data-testid="connect"
      data-local={props.store.selfHosted()}
      onClick={props.store.reload}
    >
      {props.store.connections().length}
    </button>
  ),
}));

import ModelPanel from '../../../src/components/store/ModelPanel';
import ModelPage from '../../../src/pages/ModelPage';
import { usePanel } from '../../../src/services/panel';
import { createStoreData } from '../../../src/services/store-data';

const offer = (provider: string, over: Partial<StoreOffer> = {}): StoreOffer => ({
  provider,
  provider_name: provider.toUpperCase(),
  auth_type: 'api_key',
  model: 'gpt',
  request_model: null,
  input_price: 1,
  output_price: 2,
  context_window: null,
  connections: [],
  ...over,
});
const on = (id: string, active = true) => ({ id, label: 'Work', active });
const item = (over: Partial<ModelItem> = {}): ModelItem => ({
  kind: 'model',
  id: 'openai/gpt',
  name: 'GPT',
  maker: 'openai',
  maker_name: 'OpenAI',
  active: false,
  context_window: 128_000,
  input_modalities: ['text'],
  output_modalities: ['text'],
  features: ['tools'],
  offers: [offer('openai')],
  ...over,
});
const IN_USE = item({
  active: true,
  offers: [
    offer('openai', { connections: [on('c1')], request_model: 'openai/gpt' }),
    offer('anthropic', {
      auth_type: 'subscription',
      connections: [on('c2')],
      request_model: 'anthropic/gpt-subscription',
    }),
  ],
});
const key = (name: string, over: Partial<ModelKey> = {}): ModelKey => ({
  name,
  display_name: name,
  platform: null,
  can_use: true,
  routes: [],
  named: null,
  limited: false,
  redirects: [],
  ...over,
});

const Panel = () => {
  const panel = usePanel();
  const store = createStoreData();
  return <ModelPanel store={store} panel={panel} />;
};
function open(address = '/models/openai/gpt') {
  const history = createMemoryHistory();
  history.set({ value: address });
  render(() => (
    <MetaProvider>
      <MemoryRouter history={history}>
        <Route path="/models" component={Panel} />
        <Route path="/models/:maker/:slug" component={ModelPage} />
      </MemoryRouter>
    </MetaProvider>
  ));
  return history;
}
const product = () => screen.findByRole('article', { name: 'GPT' });

beforeEach(() => {
  vi.clearAllMocks();
  api.getStoreModels.mockResolvedValue([item()]);
  api.getStoreUsage.mockResolvedValue({ models: [], connections: [] });
  api.getProviders.mockResolvedValue({ providers: [] });
  api.getModelKeys.mockResolvedValue([]);
  api.changeModelSelection.mockResolvedValue(undefined);
  api.getAgentKey.mockResolvedValue({ apiKey: 'mnfst_secret_value', keyPrefix: 'mnfst_secret' });
});

describe('product page of a model', () => {
  it('says what it is, and what nobody publishes', async () => {
    api.getStoreModels.mockResolvedValue([
      item({
        context_window: null,
        output_modalities: null,
        features: [],
        offers: [offer('openai', { input_price: null, output_price: null })],
      }),
    ]);
    open();
    const page = await product();
    expect(page.textContent).toContain('GPT is a model made by OpenAI.');
    expect(within(page).getAllByText('Not published')).toHaveLength(4);
    expect(page.textContent).not.toMatch(/rating|review|install/i);
    expect(within(page).queryByRole('tab')).toBeNull();
    expect(api.getModelKeys).not.toHaveBeenCalled();
  });

  it('shows the same content in the panel, with a link to the page', async () => {
    open();
    const onPage = (await product()).textContent;
    document.body.innerHTML = '';
    open('/models?panel=model:openai/gpt');
    expect((await product()).textContent).toBe(onPage);
    expect(screen.getByLabelText('Open as a page').getAttribute('href')).toBe('/models/openai/gpt');
  });

  it('says when there is no such model', async () => {
    open('/models/openai/nope');
    expect(await screen.findByText('Manifest has no model with this name')).toBeTruthy();
    open('/models?panel=model:nope');
    expect(await screen.findByText('Manifest has no model with this name.')).toBeTruthy();
  });

  it('offers to retry when the models do not load', async () => {
    api.getStoreModels.mockRejectedValueOnce(new Error('down'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    expect(await product()).toBeTruthy();
  });

  it('goes back from what the panel showed before', async () => {
    const Deeper = () => {
      const panel = usePanel();
      const store = createStoreData();
      return (
        <>
          <button onClick={() => panel.push('model', 'openai/gpt')}>deeper</button>
          <ModelPanel store={store} panel={panel} />
        </>
      );
    };
    const history = createMemoryHistory();
    history.set({ value: '/models?panel=add' });
    render(() => (
      <MemoryRouter history={history}>
        <Route path="/models" component={Deeper} />
      </MemoryRouter>
    ));
    fireEvent.click(await screen.findByText('deeper'));
    await product();
    expect(screen.getByRole('button', { name: /Back/ })).toBeTruthy();
  });
});

describe('Get', () => {
  it('opens the provider when it is the only one', async () => {
    const history = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Get this model' }));
    await waitFor(() => expect(history.get()).toContain('panel=get:api_key:openai:gpt'));
  });

  it("takes the maker's own offer, else the cheapest", async () => {
    api.getStoreModels.mockResolvedValue([
      item({
        offers: [offer('bedrock', { input_price: 0.5 }), offer('openai'), offer('azure')],
      }),
    ]);
    const history = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Get this model' }));
    await waitFor(() => expect(history.get()).toContain('panel=get:api_key:openai:gpt'));
    document.body.innerHTML = '';
    api.getStoreModels.mockResolvedValue([
      item({
        offers: [
          offer('azure', { input_price: null }),
          offer('bedrock', { input_price: 3 }),
          offer('vertex', { input_price: 0.5 }),
        ],
      }),
    ]);
    const other = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Get this model' }));
    await waitFor(() => expect(other.get()).toContain('panel=get:api_key:vertex:gpt'));
  });

  it('gets the model from the provider of a line', async () => {
    api.getStoreModels.mockResolvedValue([
      item({ offers: [offer('openai'), offer('bedrock', { model: 'eu.gpt' })] }),
    ]);
    const history = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Get GPT with BEDROCK' }));
    await waitFor(() => expect(history.get()).toContain('panel=get:api_key:bedrock:eu.gpt'));
  });

  it('takes one click when the provider is connected', async () => {
    const connected = item({
      offers: [offer('openai', { connections: [on('c1', false)] }), offer('bedrock')],
    });
    api.getStoreModels.mockResolvedValueOnce([connected]).mockResolvedValue([IN_USE]);
    open();
    const offers = within(await screen.findByRole('table', { name: 'Get it from' }));
    expect(offers.getAllByRole('row')[1]!.textContent).toContain('Work');
    expect(offers.getAllByRole('row')[2]!.textContent).toContain('Not connected');
    fireEvent.click(screen.getByRole('button', { name: 'Get this model' }));
    expect(await screen.findByRole('button', { name: 'Use this model' })).toBeTruthy();
    expect(api.changeModelSelection).toHaveBeenCalledWith([
      { connection_id: 'c1', activate: ['gpt'] },
    ]);
    await waitFor(() =>
      expect(api.success).toHaveBeenCalledWith('GPT is on', undefined, {
        label: 'Undo',
        run: expect.any(Function),
      }),
    );
    api.success.mock.calls[0]![2].run();
    expect(api.changeModelSelection).toHaveBeenLastCalledWith([
      { connection_id: 'c1', deactivate: ['gpt'] },
    ]);
  });

  it('shows no Get when no provider serves the model', async () => {
    api.getStoreModels.mockResolvedValue([item({ offers: [] })]);
    open();
    await product();
    expect(screen.queryByRole('button', { name: 'Get this model' })).toBeNull();
  });

  it('can be clicked again after a failure', async () => {
    api.getStoreModels.mockResolvedValue([
      item({ offers: [offer('openai', { connections: [on('c1', false)] })] }),
    ]);
    api.changeModelSelection.mockRejectedValue(new Error('no'));
    open();
    const get = (await screen.findByRole('button', {
      name: 'Get this model',
    })) as HTMLButtonElement;
    fireEvent.click(get);
    expect(get.disabled).toBe(true);
    await waitFor(() => expect(get.disabled).toBe(false));
    expect(api.success).not.toHaveBeenCalled();
  });
});

describe('Connect, from the page of a model', () => {
  it('shows the model again once the provider is connected', async () => {
    api.getStoreModels.mockResolvedValueOnce([item()]).mockResolvedValue([IN_USE]);
    open();
    await product();
    fireEvent.click(screen.getByTestId('connect'));
    expect(await screen.findByRole('button', { name: 'Use this model' })).toBeTruthy();
    expect(screen.getByTestId('connect').textContent).toBe('0');
    expect(screen.getByTestId('connect').getAttribute('data-local')).toBe('true');
  });
});

describe('Switch on a line of Get it from', () => {
  beforeEach(() => api.getStoreModels.mockResolvedValue([IN_USE]));

  it('turns a model off with a provider', async () => {
    open();
    fireEvent.click(await screen.findByRole('switch', { name: 'Use GPT with OPENAI' }));
    await waitFor(() =>
      expect(api.changeModelSelection).toHaveBeenCalledWith([
        { connection_id: 'c1', deactivate: ['gpt'] },
      ]),
    );
    expect(api.getStoreModels.mock.calls.length).toBeGreaterThan(1);
  });

  it('opens the models of the connection when a route would lose it', async () => {
    const route = { provider: 'openai', authType: 'api_key', model: 'gpt' };
    api.getModelUses.mockResolvedValueOnce({
      keys: [{ name: 'k', display_name: 'k', platform: null, allowed: null, connections: ['c1'] }],
      choices: [{ ...route, connections: ['c1'] }],
      uses: [
        {
          key: 'k',
          route,
          listed: route,
          item_id: 'openai/gpt',
          name: 'GPT',
          where: 'tier',
          where_name: 'default',
          role: 'primary',
          position: 0,
          live: true,
          requests: null,
          has_params: false,
        },
      ],
    } as never);
    const history = open();
    fireEvent.click(await screen.findByRole('switch', { name: 'Use GPT with OPENAI' }));
    await waitFor(() =>
      expect(decodeURIComponent(history.get())).toContain('panel=models:c1~off:gpt'),
    );
    expect(api.changeModelSelection).not.toHaveBeenCalled();
  });

  it('turns it on again with a provider', async () => {
    api.getStoreModels.mockResolvedValue([
      item({
        active: true,
        offers: [
          offer('openai', { connections: [on('c1')] }),
          offer('bedrock', { connections: [on('c3', false)] }),
        ],
      }),
    ]);
    open();
    fireEvent.click(await screen.findByRole('switch', { name: 'Use GPT with BEDROCK' }));
    await waitFor(() =>
      expect(api.changeModelSelection).toHaveBeenCalledWith([
        { connection_id: 'c3', activate: ['gpt'] },
      ]),
    );
  });
});

describe('page of a model from one provider', () => {
  const FROM_OPENAI = '/models/openai/gpt?from=api_key%3Aopenai%3Agpt';
  const FROM_ANTHROPIC = '/models/openai/gpt?from=subscription%3Aanthropic%3Agpt';
  const route = (provider: string, authType: string) =>
    ({
      where: 'tier',
      where_name: 'default',
      role: 'primary',
      position: 0,
      live: true,
      route: { provider, authType, model: 'gpt' },
    }) as unknown as ModelKey['routes'][number];

  beforeEach(() => api.getStoreModels.mockResolvedValue([IN_USE]));

  it('is about that provider: its price, the name to send, and the others last', async () => {
    api.getStoreModels.mockResolvedValue([
      {
        ...IN_USE,
        offers: [{ ...IN_USE.offers[0], context_window: 64_000 }, IN_USE.offers[1]],
      },
    ]);
    const history = open(FROM_OPENAI);
    const page = await product();
    expect(page.textContent).toContain('OPENAIPay per use');
    expect(page.textContent).toContain('Price$1 / $2');
    expect(page.textContent).toContain('64k tokens');
    expect(page.textContent).toContain('Name to sendopenai/gpt');
    expect(within(page).getByRole('button', { name: 'Copy' })).toBeDefined();

    // What is about the model stands apart from what is about the provider.
    // The status is a switch at the top, at the end of the line of the name.
    const status = within(page).getByRole('switch', { name: 'Status of GPT with OPENAI' });
    expect(status.textContent).toBe('Status');
    expect(status.getAttribute('aria-checked')).toBe('true');
    expect(status.closest('header')).not.toBeNull();
    expect(screen.getByRole('region', { name: 'Name to send' }).textContent).toContain(
      'Name to sendopenai/gpt',
    );
    const provider = screen.getByRole('heading', { name: 'Provider' }).closest('section')!;
    expect(provider.textContent).toBe('ProviderOPENAIConnection name:WorkPay per use');
    expect(provider.textContent).not.toContain('Name to send');
    expect(screen.queryByText('Your last 30 days')).toBeNull();

    const others = screen.getByRole('table', { name: 'Providers with this model' });
    expect(others.textContent).toContain('ANTHROPICSubscriptionIncluded');
    fireEvent.click(within(others).getByRole('button', { name: /GPT from ANTHROPIC/ }));
    await waitFor(() => expect(history.get()).toBe(FROM_ANTHROPIC));
    const next = await product();
    await waitFor(() => expect(next.textContent).toContain('ANTHROPICSubscription'));
    expect((await product()).textContent).toContain('PriceIncluded');
    expect((await product()).textContent).toContain('128k tokens');
    expect((await product()).textContent).toContain('Name to sendanthropic/gpt-subscription');
  });

  it('turns the model off from the line of its provider', async () => {
    open(FROM_OPENAI);
    await product();
    fireEvent.click(screen.getByRole('switch', { name: 'Status of GPT with OPENAI' }));
    await waitFor(() =>
      expect(api.changeModelSelection).toHaveBeenCalledWith([
        expect.objectContaining({ deactivate: ['gpt'] }),
      ]),
    );
  });

  it('turns on a model that is off from the status at the top, with no Get', async () => {
    api.getStoreModels.mockResolvedValue([
      item({ offers: [offer('openai', { connections: [on('c1', false)] })] }),
    ]);
    open(FROM_OPENAI);
    const page = await product();
    const status = within(page).getByRole('switch', { name: 'Status of GPT with OPENAI' });
    expect(status.textContent).toBe('Status');
    expect(status.getAttribute('aria-checked')).toBe('false');
    expect(within(page).queryByRole('button', { name: 'Get this model' })).toBeNull();
    fireEvent.click(status);
    await waitFor(() =>
      expect(api.changeModelSelection).toHaveBeenCalledWith([
        { connection_id: 'c1', activate: ['gpt'] },
      ]),
    );
  });

  it('opens another provider deeper in the panel, and links to its page', async () => {
    const history = open('/models?panel=model:openai/gpt~api_key:openai:gpt');
    await product();
    expect(screen.getByRole('link', { name: 'Open as a page' }).getAttribute('href')).toBe(
      FROM_OPENAI,
    );
    fireEvent.click(await screen.findByRole('button', { name: /GPT from ANTHROPIC/ }));
    await waitFor(() =>
      expect(history.get()).toContain('panel=model:openai/gpt~subscription:anthropic:gpt'),
    );
    expect((await product()).textContent).toContain('ANTHROPICSubscription');
  });

  it('shows the whole model when it has no such offer', async () => {
    open('/models/openai/gpt?from=api_key%3Agone%3Agpt');
    expect(await screen.findByRole('table', { name: 'Get it from' })).toBeDefined();
    expect(screen.queryByText('Providers with this model')).toBeNull();
    expect((await product()).textContent).not.toContain('Name to send');
  });

  it('says Get for a provider that does not serve it yet, with no name to send', async () => {
    api.getStoreModels.mockResolvedValue([
      { ...IN_USE, offers: [...IN_USE.offers, offer('mistral', { input_price: null })] },
    ]);
    const history = open('/models/openai/gpt?from=api_key%3Amistral%3Agpt');
    const page = await product();
    expect(page.textContent).toContain('PriceNot published');
    expect(page.textContent).not.toContain('Name to send');
    expect(screen.queryByRole('tab')).toBeNull();
    expect(within(page).getByRole('button', { name: 'Get this model' })).toBeDefined();
    // The line of the provider has the same Get.
    const provider = screen.getByRole('heading', { name: 'Provider' }).closest('section')!;
    expect(provider.textContent).toContain('Not connected');
    // No switch at the top while no connection serves it; the table has the same Get.
    expect(within(page).queryByRole('switch', { name: /with mistral/i })).toBeNull();
    fireEvent.click(within(page).getByRole('button', { name: /^Get GPT with mistral/i }));
    await waitFor(() => expect(history.get()).toContain('panel=get:api_key:mistral:gpt'));
  });

  it('counts the keys and the usage that go through that provider only', async () => {
    api.getModelKeys.mockResolvedValue([
      key('hermes', { routes: [route('OpenAI', 'api_key'), route('anthropic', 'subscription')] }),
    ]);
    const row = { attempts: 1, tokens: 5, cost_usd: 2, connection_id: 'c1' };
    api.getStoreUsage.mockResolvedValue({
      connections: [],
      models: [{ id: 'openai/gpt', usage: [{ ...row, provider: 'openai', auth_type: 'api_key' }] }],
    });
    open(FROM_OPENAI);
    fireEvent.click(await screen.findByRole('tab', { name: 'Usage' }));
    const usage = await screen.findByTestId('usage');
    expect(usage.dataset.offer).toBe('openai');
    expect(usage.dataset.routes).toBe('1');
  });

  it('has no Usage tab for a provider no key goes through', async () => {
    api.getModelKeys.mockResolvedValue([key('hermes', { routes: [route('openai', 'api_key')] })]);
    open(FROM_ANTHROPIC);
    fireEvent.click(await screen.findByRole('button', { name: 'Use this model' }));
    expect(screen.queryByRole('tab')).toBeNull();
  });
});

describe('Usage', () => {
  beforeEach(() => api.getStoreModels.mockResolvedValue([IN_USE]));
  const route = {
    where: 'tier',
    where_name: 'default',
    role: 'fallback',
    position: 1,
    live: true,
    route: {},
  } as unknown as ModelKey['routes'][number];

  it('shows the usage of the model, with its keys, and replaces from there', async () => {
    api.getModelKeys.mockResolvedValue([key('hermes', { routes: [route] }), key('b'), key('c')]);
    const history = open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Usage' }));
    const usage = await screen.findByTestId('usage');
    expect(screen.queryByRole('button', { name: 'Use this model' })).toBeNull();
    expect(usage.dataset.keys).toBe('3');
    expect(usage.dataset.item).toBe('openai/gpt');
    expect(usage.dataset.connection).toBe('');
    fireEvent.click(within(usage).getByRole('button', { name: 'pick' }));
    expect(screen.getByTestId('usage').dataset.connection).toBe('c9');
    fireEvent.click(within(usage).getByRole('button', { name: 'replace' }));
    await waitFor(() => expect(history.get()).toContain('panel=replace:openai/gpt'));
  });

  it('has no Usage tab while no key uses it, and says Use', async () => {
    api.getModelKeys.mockResolvedValue([key('hermes')]);
    const history = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Use this model' }));
    await waitFor(() => expect(history.get()).toContain('panel=route:openai/gpt'));
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('offers to retry when the keys do not load', async () => {
    api.getModelKeys.mockRejectedValueOnce(new Error('down')).mockResolvedValue([key('hermes')]);
    api.getStoreUsage.mockResolvedValue({
      connections: [],
      models: [
        {
          id: 'openai/gpt',
          usage: [
            {
              provider: 'openai',
              auth_type: 'api_key',
              attempts: 1,
              tokens: 5,
              cost_usd: 2,
              connection_id: 'c1',
            },
          ],
        },
      ],
    });
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Usage' }));
    expect(screen.queryByRole('button', { name: 'Use this model' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('usage')).toBeDefined();
  });

  it('opens Use deeper in the panel', async () => {
    const history = open('/models?panel=model:openai/gpt');
    fireEvent.click(await screen.findByRole('button', { name: 'Use this model' }));
    await waitFor(() => expect(history.get()).toContain('panel=route:openai/gpt'));
    expect(history.get()).not.toContain('panel=model');
  });

  it('shows the usage of each connection, a removed one included', async () => {
    api.getProviders.mockResolvedValue({
      providers: [
        {
          provider: 'openai',
          auth_type: 'api_key',
          display_name: null,
          connections: [{ id: 'c1', label: 'Work', is_active: true, cached_model_count: 1 }],
        },
      ],
    });
    const row = { provider: 'openai', auth_type: 'api_key', attempts: 1, tokens: 5, cost_usd: 2 };
    api.getStoreUsage.mockResolvedValue({
      connections: [],
      models: [
        {
          id: 'openai/gpt',
          usage: [
            { ...row, connection_id: 'c1' },
            { ...row, connection_id: null, auth_type: 'subscription', attempts: 3, cost_usd: null },
          ],
        },
      ],
    });
    api.getStoreModels.mockResolvedValue([
      { ...IN_USE, offers: [...IN_USE.offers, offer('openai', { auth_type: 'subscription' })] },
    ]);
    open();
    const offers = within(await screen.findByRole('table', { name: 'Get it from' }));
    const line = (text: string) =>
      offers.getAllByRole('row').find((row) => row.textContent!.includes(text))!;
    expect(line('Pay per use').textContent).toContain('$2.00');
    expect(line('OPENAISubscription').textContent).toContain('Disconnected');
    const usage = (await screen.findByText('Your last 30 days')).closest('section')!;
    expect(usage.textContent).toContain('OpenAI · WorkPay per use$2.001 call');
    expect(usage.textContent).toContain('A removed connectionSubscription5 tokens3 calls');

    // No key routes to it, yet it served requests: the Usage tab is there, without a count.
    expect(screen.getByRole('tab', { name: 'Usage' })).toBeDefined();
    fireEvent.click(within(usage).getByRole('button', { name: /Work/ }));
    expect((await screen.findByTestId('usage')).dataset.connection).toBe('c1');
    fireEvent.click(screen.getByRole('tab', { name: 'About' }));
    const again = (await screen.findByText('Your last 30 days')).closest('section')!;
    fireEvent.click(within(again).getByRole('button', { name: /A removed connection/ }));
    expect((await screen.findByTestId('usage')).dataset.connection).toBe('');
  });
});
