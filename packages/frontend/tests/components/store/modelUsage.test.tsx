import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { MemoryRouter, Route } from '@solidjs/router';
import { createSignal } from 'solid-js';
import type { ModelItem, ModelKey, ModelOverview, StoreOffer } from 'manifest-shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getModelOverview: vi.fn(), getPageLayout: vi.fn() }));
vi.mock('../../../src/services/api/store.js', () => ({ getModelOverview: api.getModelOverview }));
vi.mock('../../../src/services/api/page-layouts.js', () => ({
  getPageLayout: api.getPageLayout,
  savePageLayout: vi.fn(),
}));
vi.mock('../../../src/components/Select.jsx', () => ({
  default: (props: any) => (
    <select
      aria-label={props.label}
      value={props.value}
      onChange={(e: any) => props.onChange(e.target.value)}
    >
      {props.options.map((o: any) => (
        <option value={o.value}>{o.label}</option>
      ))}
    </select>
  ),
}));
vi.mock('../../../src/components/UnifiedChartCard.jsx', () => ({
  default: (props: any) => (
    <div
      data-testid="chart"
      data-tab={props.activeTab}
      data-range={props.range}
      data-cost={props.costValue}
      data-requests={props.requestsValue}
      data-token-total={props.tokensValue}
      data-attempts={JSON.stringify(props.agentRequestTimeseries)}
      data-tokens={JSON.stringify(props.agentTimeseries)}
      data-costs={JSON.stringify(props.agentCostTimeseries)}
    >
      <button onClick={() => props.onTabChange('cost')}>cost</button>
    </div>
  ),
}));

import ModelUsage, { howText, spendText } from '../../../src/components/store/ModelUsage';

const ITEM = {
  id: 'openai/gpt',
  offers: [{ provider: 'openai', connections: [{ id: 'c1' }] }, { connections: [] }],
} as unknown as ModelItem;
const key = (name: string, over: Partial<ModelKey> = {}): ModelKey => ({
  name,
  display_name: name.toUpperCase(),
  platform: null,
  can_use: true,
  routes: [],
  named: null,
  limited: false,
  redirects: [],
  ...over,
});
const route = (where_name: string) =>
  ({ where: 'tier', where_name, role: 'primary', position: 0, live: true, route: {} }) as never;
const totals = { attempts: 10, succeeded: 9, tokens: 1500, cost_usd: 2 };
const overview = (over: Partial<ModelOverview> = {}): ModelOverview => ({
  range: '30d',
  totals,
  keys: [
    { name: 'hermes', ...totals, last_used_at: new Date().toISOString() },
    { name: 'gone', attempts: 1, succeeded: 1, tokens: 20, cost_usd: null, last_used_at: 'x' },
  ],
  connections: [],
  series: {
    keys: ['hermes'],
    attempts: [{ date: '2026-12-01', hermes: 10 }],
    tokens: [{ hour: '2026-12-01T10:00:00Z', hermes: 1500 }],
    cost: [],
  },
  ...over,
});
const store = {
  connections: () => [{ id: 'c1', name: 'OpenAI', authType: 'api_key', label: 'Work' }],
  usageOf: () => [{ connection_id: 'old' }, { connection_id: null }],
} as never;

function show(keys: ModelKey[], start = '', offer?: StoreOffer) {
  const [connection, setConnection] = createSignal(start);
  const onReplace = vi.fn();
  render(() => (
    <MemoryRouter>
      <Route
        path="*"
        component={() => (
          <ModelUsage
            item={ITEM}
            offer={offer}
            keys={keys}
            store={store}
            connection={connection}
            onConnection={setConnection}
            onReplace={onReplace}
          />
        )}
      />
    </MemoryRouter>
  ));
  return { onReplace, connection };
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getPageLayout.mockResolvedValue(null);
  api.getModelOverview.mockResolvedValue(overview());
});

describe('usage of a model', () => {
  it('shows the figures, the chart and the keys, each key linked to its routing', async () => {
    const { onReplace } = show([
      key('hermes', { routes: [route('default'), route('vip')] }),
      key('idle', { routes: [route('default')] }),
      key('free'),
      key('shut', { can_use: false }),
    ]);
    const table = within(await screen.findByRole('table', { name: 'Keys' }));
    expect(api.getModelOverview).toHaveBeenCalledWith('openai/gpt', {
      range: '30d',
      provider: undefined,
      auth_type: undefined,
      connection: '',
      agent: '',
    });
    const figures = [...document.querySelectorAll('.overview-stat-card')].map((c) => c.textContent);
    expect(figures).toEqual(['Attempts10', 'Succeeded90%', 'Tokens1.5k', 'Cost$2.00']);
    const [, hermes, idle, gone] = table.getAllByRole('row');
    expect(hermes.getAttribute('href')).toBe('/keys/hermes/routing?highlight=default,vip');
    expect(hermes.textContent).toContain('HERMES');
    expect(hermes.textContent).toContain('10$2.00');
    expect(idle.textContent).toContain('———');
    // A key that used the model and no longer exists keeps its line.
    expect(gone.getAttribute('href')).toBe('/keys/gone/routing');
    expect(gone.textContent).toContain('gone—120 tokens—');

    const chart = screen.getByTestId('chart');
    expect(JSON.parse(chart.dataset.attempts!)).toEqual({
      agents: ['HERMES'],
      timeseries: [{ date: '2026-12-01', HERMES: 10 }],
    });
    expect(JSON.parse(chart.dataset.tokens!).timeseries[0].hour).toBe('2026-12-01T10:00:00Z');
    fireEvent.click(within(chart).getByRole('button', { name: 'cost' }));
    expect(screen.getByTestId('chart').dataset.tab).toBe('cost');

    expect(hermes.textContent).toContain('Manage');
    fireEvent.click(screen.getByRole('button', { name: 'Replace it with another model…' }));
    expect(onReplace).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Page options' })).toBeDefined();
  });

  it('reads again for a period, a connection and a key', async () => {
    const { connection } = show(
      [key('hermes', { routes: [route('default')] }), key('b')],
      'gone-c',
    );
    await screen.findByRole('table', { name: 'Keys' });
    const options = [...screen.getByLabelText('Connection').querySelectorAll('option')];
    expect(options.map((o) => o.textContent)).toEqual([
      'All connections',
      'OpenAI · Work',
      'A removed connection',
      'A removed connection',
    ]);
    fireEvent.change(screen.getByLabelText('Connection'), { target: { value: 'c1' } });
    expect(connection()).toBe('c1');
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: '24h' } });
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'b' } });
    await waitFor(() =>
      expect(api.getModelOverview).toHaveBeenLastCalledWith('openai/gpt', {
        range: '24h',
        provider: undefined,
        auth_type: undefined,
        connection: 'c1',
        agent: 'b',
      }),
    );
    // Only the key asked for, and what it used.
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(3));
    expect(screen.getByRole('button', { name: 'Replace it with another model…' })).toBeDefined();
  });

  it('keeps to one provider on the page of its offer', async () => {
    const offer = {
      provider: 'openai',
      auth_type: 'api_key',
      connections: [{ id: 'c1' }],
    } as unknown as StoreOffer;
    const mine = { provider: 'OpenAI', auth_type: 'api_key' };
    const usageOf = () => [
      { ...mine, connection_id: 'old' },
      { ...mine, connection_id: null },
      { provider: 'openai', auth_type: 'subscription', connection_id: 'plan' },
    ];
    const [connection, setConnection] = createSignal('');
    render(() => (
      <MemoryRouter>
        <Route
          path="*"
          component={() => (
            <ModelUsage
              item={ITEM}
              offer={offer}
              keys={[]}
              store={{ connections: () => [], usageOf } as never}
              connection={connection}
              onConnection={setConnection}
              onReplace={vi.fn()}
            />
          )}
        />
      </MemoryRouter>
    ));
    await screen.findByRole('table', { name: 'Keys' });
    expect(api.getModelOverview).toHaveBeenCalledWith('openai/gpt', {
      range: '30d',
      provider: 'openai',
      auth_type: 'api_key',
      connection: '',
      agent: '',
    });
    expect(screen.getByLabelText('Connection').querySelectorAll('option')).toHaveLength(3);
  });

  it('says so when nothing used the model, and when nothing was paid', async () => {
    api.getModelOverview.mockResolvedValue(
      overview({
        totals: { attempts: 0, succeeded: 0, tokens: 0, cost_usd: null },
        keys: [],
        series: undefined as never,
      }),
    );
    show([key('free')]);
    expect(await screen.findByText('No key used this model in this period.')).toBeDefined();
    const figures = [...document.querySelectorAll('.overview-stat-card')].map((c) => c.textContent);
    expect(figures).toEqual(['Attempts0', 'Succeeded—', 'Tokens0', 'Cost—']);
    expect(screen.getByTestId('chart').dataset.cost).toBe('0');
    expect(screen.getByTestId('chart').dataset.requests).toBe('0');
    expect(screen.getByTestId('chart').dataset.tokenTotal).toBe('0');
    expect(screen.getByTestId('chart').dataset.attempts).toBeUndefined();
    expect(screen.queryByRole('button', { name: /Replace/ })).toBeNull();
    expect(document.body.textContent).not.toContain('can use it');
  });

  it('says when the usage cannot be loaded', async () => {
    api.getModelOverview.mockRejectedValue(new Error('down'));
    show([]);
    expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded');
    expect(screen.queryByRole('button', { name: 'Page options' })).toBeNull();
  });
});

describe('texts of the usage', () => {
  it('says what was spent', () => {
    expect(spendText({ cost_usd: 1.5, tokens: 10 })).toBe('$1.50');
    expect(spendText({ cost_usd: null, tokens: 1200 })).toBe('1.2k tokens');
    expect(spendText({ cost_usd: null, tokens: 0 })).toBe('—');
  });

  it('says every way a key depends on the model', () => {
    expect(howText(undefined)).toBe('');
    expect(
      howText(
        key('k', {
          routes: [route('default')],
          redirects: ['openai/old'],
          named: { requests: 1, last_at: '' },
        }),
      ),
    ).toBe(
      'Default routing · Requests for openai/old come here · Called by name, 1 request in 30 days',
    );
    expect(howText(key('k', { named: { requests: 1200, last_at: '' } }))).toBe(
      'Called by name, 1.2k requests in 30 days',
    );
  });
});
