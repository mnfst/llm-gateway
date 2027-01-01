import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { Show } from 'solid-js';
import { createMutable } from 'solid-js/store';

/**
 * Targeted coverage for GlobalOverview's key/provider multi-select
 * `onUnselectAll` callback. The real `FilterSelect` only renders a "Select all"
 * button, so `onUnselectAll` is unreachable through its DOM — we stub
 * FilterSelect to expose the callback as a button and assert the page clears the
 * selection and persists an empty set to sessionStorage.
 */

const apiMocks = vi.hoisted(() => ({
  getAgents: vi.fn(),
  getGlobalProviders: vi.fn(),
  getGlobalProviderUsage: vi.fn(),
  getOverview: vi.fn(),
  getModelUsage: vi.fn(),
  getRecentRequests: vi.fn(),
  getOverviewAgentUsage: vi.fn(),
  getOverviewProviderUsage: vi.fn(),
  getBillingStatus: vi.fn(),
  getTags: vi.fn(),
  getAutofixStats: vi.fn(),
  getAutofixTimeseries: vi.fn(),
  getPerAgentReliability: vi.fn(),
  getPerProviderReliability: vi.fn(),
  getPerModelReliability: vi.fn(),
  setSearchParams: vi.fn(),
  navigate: vi.fn(),
  ensureDefaultKey: vi.fn(),
  refreshAgents: vi.fn(),
}));

const sseMocks = vi.hoisted(() => ({
  bumpAgent: undefined as undefined | (() => void),
  bumpAnalytics: undefined as undefined | (() => void),
  bumpMessage: undefined as undefined | (() => void),
  reset: undefined as undefined | (() => void),
}));

let filterSelectProps: {
  onUnselectAll: () => void;
  onSelectAll: () => void;
  items: string[];
} | null = null;
let mockSearchParams: Record<string, string | undefined> = {};

vi.mock('@solidjs/meta', () => ({
  Title: (props: { children: unknown }) => <title>{props.children}</title>,
}));

vi.mock('@solidjs/router', () => ({
  A: (props: { href: string; children: unknown; class?: string }) => (
    <a href={props.href} class={props.class}>
      {props.children}
    </a>
  ),
  useNavigate: () => apiMocks.navigate,
  useSearchParams: () => [mockSearchParams, apiMocks.setSearchParams],
}));

vi.mock('../../src/services/api.js', async () => {
  const providers = await vi.importActual<typeof import('../../src/services/api/providers')>(
    '../../src/services/api/providers',
  );
  return {
    getAgents: (...args: unknown[]) => apiMocks.getAgents(...args),
    ensureDefaultKey: (...args: unknown[]) => apiMocks.ensureDefaultKey(...args),
    getGlobalProviders: (...args: unknown[]) => apiMocks.getGlobalProviders(...args),
    getGlobalProviderUsage: (...args: unknown[]) => apiMocks.getGlobalProviderUsage(...args),
    getRecentRequests: (...args: unknown[]) => apiMocks.getRecentRequests(...args),
    mergeUsage: providers.mergeUsage,
  };
});

vi.mock('../../src/services/api/analytics.js', () => ({
  RECOVERED_REQUESTS_TOOLTIP: 'Successful requests that were recovered by Autofix or fallback.',
  REQUEST_SUCCESS_RATE_TOOLTIP:
    'Successful requests over all requests. Recovered requests count as successful.',
  totalAttemptsTooltip: (doctor: boolean) =>
    doctor
      ? 'Every provider call counts here, including fallback retries and autofixed attempts. One request can produce several attempts.'
      : 'Every provider call counts here, including fallback retries. One request can produce several attempts.',
  MODEL_SUCCESS_RATE_TOOLTIP: 'Successful attempts over all attempts for this model.',
  PROVIDER_SUCCESS_RATE_TOOLTIP: 'Successful attempts over all attempts for this provider.',
  CONNECTION_SUCCESS_RATE_TOOLTIP:
    'Successful attempts over all attempts for this connection, on the filtered period.',
  HARNESS_SUCCESS_RATE_TOOLTIP: 'Successful requests over all requests for this key.',
  HARNESS_TOTAL_REQUESTS_TOOLTIP:
    'Logical requests from this key, one per call, whatever the number of attempts.',
  attemptSuccessRate: (row: { attempts: number; succeeded?: number }) =>
    !row.attempts || row.succeeded == null ? null : row.succeeded / row.attempts,
  selfHealedCount: (row: { autofixed: number; fallback_saves?: number }) =>
    row.autofixed + (row.fallback_saves ?? 0),
  successRate: (row: { requests: number; succeeded?: number }) =>
    !row.requests || row.succeeded == null ? null : row.succeeded / row.requests,
  getPerAgentReliability: (...args: unknown[]) => {
    apiMocks.getPerAgentReliability(...args);
    return Promise.resolve([
      {
        agent_name: 'demo-agent',
        requests: 18,
        failed: 1,
        autofixed: 1,
        fallback_saves: 1,
        succeeded: 17,
      },
    ]);
  },
  getOverview: (...args: unknown[]) => apiMocks.getOverview(...args),
  getModelUsage: (...args: unknown[]) => apiMocks.getModelUsage(...args),
  getOverviewAgentUsage: (...args: unknown[]) => apiMocks.getOverviewAgentUsage(...args),
  getOverviewProviderUsage: (...args: unknown[]) => apiMocks.getOverviewProviderUsage(...args),
  getAutofixStats: (...args: unknown[]) =>
    Promise.resolve(apiMocks.getAutofixStats(...args) ?? null),
  getAutofixTimeseries: (...args: unknown[]) =>
    Promise.resolve(
      apiMocks.getAutofixTimeseries(...args) ?? {
        range: '7d',
        by: 'disposition',
        keys: [],
        buckets: [],
      },
    ),
  getPerProviderReliability: (...args: unknown[]) =>
    Promise.resolve(
      apiMocks.getPerProviderReliability(...args) ?? [
        {
          provider: 'openai',
          auth_type: 'api_key',
          key_label: 'Default',
          attempts: 10,
          succeeded: 7,
        },
      ],
    ),
  getPerModelReliability: (...args: unknown[]) => {
    apiMocks.getPerModelReliability(...args);
    return Promise.resolve([]);
  },
}));

// The saved layout of the page. Null: the account kept the default one.
const mockGetPageLayout = vi.fn();
const mockSavePageLayout = vi.fn();
vi.mock('../../src/services/api/page-layouts.js', () => ({
  getPageLayout: (...args: unknown[]) => mockGetPageLayout(...args) ?? Promise.resolve(null),
  savePageLayout: (...args: unknown[]) => mockSavePageLayout(...args) ?? Promise.resolve(),
}));

vi.mock('../../src/services/api/tags.js', () => ({
  getTags: (...args: unknown[]) => apiMocks.getTags(...args),
}));

vi.mock('../../src/services/api/billing.js', () => ({
  getBillingStatus: (...args: unknown[]) => apiMocks.getBillingStatus(...args),
}));

vi.mock('../../src/services/auth-client.js', () => ({
  authClient: {
    useSession: () => () => ({
      data: { user: { id: 'u1', name: 'Test User', email: 'test@test.com' } },
      isPending: false,
    }),
  },
}));

vi.mock('../../src/services/providers.js', () => ({
  PROVIDERS: [
    { id: 'openai', name: 'OpenAI' },
    { id: 'anthropic', name: 'Anthropic' },
  ],
}));

vi.mock('../../src/components/ProviderIcon.jsx', () => ({
  providerIcon: (provider: string) =>
    provider.startsWith('custom:') ? null : <span data-provider-icon={provider} />,
  customProviderLogo: () => null,
}));

// UnifiedChartCard loads the reliability chart lazily; the real one pulls in
// uPlot, which calls matchMedia (absent in jsdom) when it loads.
vi.mock('../../src/components/ReliabilityChart.jsx', () => ({
  default: () => <div data-testid="reliability-chart" />,
}));

vi.mock('../../src/components/MultiAgentTokenChart.jsx', () => ({
  AGENT_COLORS: ['#111111', '#222222', '#333333'],
  default: () => <div data-testid="multi-agent-token-chart" />,
}));

vi.mock('../../src/components/Sparkline.jsx', () => ({
  default: (props: { data: number[] }) => <span data-testid="sparkline">{props.data.length}</span>,
}));

vi.mock('../../src/components/Select.jsx', () => ({
  default: (props: {
    value: string;
    onChange: (value: string) => void;
    options: Array<{ label: string; value: string; disabled?: boolean; description?: string }>;
  }) => (
    <select value={props.value} onChange={(e) => props.onChange(e.currentTarget.value)}>
      {props.options.map((option) => (
        <option value={option.value} disabled={option.disabled}>
          {option.description ? `${option.label} · ${option.description}` : option.label}
        </option>
      ))}
    </select>
  ),
}));

// Stub FilterSelect to surface the otherwise-unreachable onUnselectAll handler.
vi.mock('../../src/components/FilterSelect.jsx', () => ({
  default: (props: {
    items: string[];
    noun: string;
    onUnselectAll: () => void;
    onSelectAll: () => void;
    onToggle: (item: string) => void;
    selected: Set<string>;
    colorMap: Record<string, string>;
  }) => {
    filterSelectProps = props;
    return (
      <div data-testid="filter-select">
        <span data-testid="filter-item-count">{props.items.length}</span>
        <span data-testid="filter-noun">{props.noun}</span>
        <span data-testid="filter-selected">{[...props.selected].join(',')}</span>
        <span data-testid="filter-colors">{Object.keys(props.colorMap).length}</span>
        <button data-testid="filter-toggle-first" onClick={() => props.onToggle(props.items[0]!)}>
          Toggle first
        </button>
        <button data-testid="filter-unselect-all" onClick={() => props.onUnselectAll()}>
          Unselect all
        </button>
        <button data-testid="filter-select-all" onClick={() => props.onSelectAll()}>
          Select all
        </button>
      </div>
    );
  },
}));

vi.mock('../../src/components/AddAgentModal.jsx', () => ({
  default: (props: { open: boolean }) => (
    <Show when={props.open}>
      <div data-testid="add-agent-modal" />
    </Show>
  ),
}));

vi.mock('../../src/components/AuthBadge.jsx', () => ({
  authLabel: (authType: string) => `auth:${authType}`,
  authBadgeFor: (authType: string | null) => <span data-auth-badge={authType ?? ''} />,
}));

vi.mock('../../src/components/GlobalOverviewSkeleton.jsx', () => ({
  default: () => <div data-testid="global-overview-skeleton" />,
}));

vi.mock('../../src/services/sse.js', async () => {
  const { createSignal } = await vi.importActual<typeof import('solid-js')>('solid-js');
  const [agentPing, setAgentPing] = createSignal(0);
  const [analyticsPing, setAnalyticsPing] = createSignal(0);
  const [messagePing, setMessagePing] = createSignal(0);
  const [routingPing, setRoutingPing] = createSignal(0);
  sseMocks.bumpAgent = () => setAgentPing((n) => n + 1);
  sseMocks.bumpAnalytics = () => setAnalyticsPing((n) => n + 1);
  sseMocks.bumpMessage = () => setMessagePing((n) => n + 1);
  sseMocks.reset = () => {
    setAgentPing(0);
    setAnalyticsPing(0);
    setMessagePing(0);
    setRoutingPing(0);
  };
  return {
    agentPing,
    analyticsPing,
    messagePing,
    routingPing,
    refreshAgents: (...args: unknown[]) => apiMocks.refreshAgents(...args),
  };
});

vi.mock('../../src/services/scroll-fade.js', () => ({
  toggleScrollFade: vi.fn(),
}));

vi.mock('../../src/services/model-display.js', () => ({
  getModelDisplayName: (slug: string) => slug,
  preloadModelDisplayNames: () => {},
}));

vi.mock('../../src/services/formatters.js', () => ({
  formatNumber: (v: number) => String(v),
  formatCost: (v: number) => `$${v.toFixed(2)}`,
  formatTimeAgo: (t: string) => t,
  customProviderColor: () => '#6366f1',
}));

vi.mock('../../src/services/routing-utils.js', () => ({
  stripCustomPrefix: (m: string) => m.replace(/^custom:[^/]+\//, ''),
}));

vi.mock('manifest-shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('manifest-shared')>()),
  platformIcon: () => 'robot',
}));

import GlobalOverview from '../../src/pages/GlobalOverview';
import { NO_TAG_COLOR, OTHER_TAG_COLOR } from '../../src/services/tag-filters';
import { ApiError } from '../../src/services/api/core';

const overviewResponse = {
  summary: {
    tokens_today: { value: 1200, trend_pct: 12 },
    cost_today: { value: 3.21, trend_pct: -4 },
    messages: { value: 18, trend_pct: 5 },
  },
};

const providersResponse = {
  providers: [
    {
      provider: 'openai',
      auth_type: 'api_key',
      connection_count: 1,
      connections: [{ id: 'conn-openai', label: 'Default', is_active: true }],
      total_models: 10,
      consumption_tokens: 1200,
      consumption_messages: 18,
      consumption_cost: 3.21,
      sparkline_7d: [1, 2, 3],
      last_used_at: '2026-06-04T10:00:00Z',
    },
  ],
};

const agentsResponse = {
  agents: [
    {
      agent_name: 'demo-agent',
      display_name: 'Demo Agent',
      agent_category: 'personal',
      agent_platform: 'codex',
      message_count: 18,
      total_tokens: 1200,
      sparkline: [1, 2, 3],
    },
  ],
};

// Two series → allAgents().length > 1 → the FilterSelect renders.
const providerTimeseries = {
  agents: ['openai', 'anthropic'],
  timeseries: [{ hour: '2026-06-04 10:00:00', openai: 1200, anthropic: 900 }],
};
const providerUsageTimeseries = {
  tokenUsage: providerTimeseries,
  messageUsage: providerTimeseries,
  costUsage: providerTimeseries,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGetPageLayout.mockReset();
  mockSavePageLayout.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('manifest_global_group', 'provider');
  filterSelectProps = null;
  mockSearchParams = {};
  sseMocks.reset?.();

  apiMocks.getAgents.mockResolvedValue(agentsResponse);
  apiMocks.ensureDefaultKey.mockResolvedValue({ agent: null });
  apiMocks.getGlobalProviders.mockResolvedValue(providersResponse);
  apiMocks.getGlobalProviderUsage.mockResolvedValue({ providers: [] });
  apiMocks.getOverview.mockResolvedValue(overviewResponse);
  apiMocks.getModelUsage.mockResolvedValue([]);
  apiMocks.getRecentRequests.mockResolvedValue({ items: [] });
  apiMocks.getOverviewAgentUsage.mockResolvedValue(providerUsageTimeseries);
  apiMocks.getOverviewProviderUsage.mockResolvedValue(providerUsageTimeseries);
  apiMocks.getTags.mockResolvedValue([]);
  apiMocks.getBillingStatus.mockResolvedValue({
    enabled: false,
    plan: 'free',
    priceMonthly: { amount: null, currency: null, interval: null },
    requests: { used: null, limit: null, periodEnd: null },
    cancelAtPeriodEnd: false,
    subscriptionPeriodEnd: null,
  });
});

afterEach(() => {
  cleanup();
});

describe('GlobalOverview filter onUnselectAll', () => {
  it('lays its blocks out as saved, and arranges them in "Layout customization"', async () => {
    mockGetPageLayout.mockResolvedValue({
      blocks: [
        { id: 'chart', span: 8 },
        { id: 'stats', span: 4 },
        { id: 'recent_requests', span: 12 },
        { id: 'model_usage', span: 12 },
        { id: 'providers', span: 12 },
        { id: 'keys', span: 12 },
      ],
      hidden: ['keys'],
    });
    const { container } = render(() => <GlobalOverview />);
    const order = () =>
      [...container.querySelectorAll('[data-block]')].map((el) => el.getAttribute('data-block'));
    await waitFor(() =>
      expect(order()).toEqual(['chart', 'stats', 'recent_requests', 'model_usage', 'providers']),
    );
    const chart = container.querySelector<HTMLElement>('[data-block="chart"]')!;
    expect(chart.style.getPropertyValue('--span')).toBe('8');

    // No button on the page: "Edit layout" sits in the menu of the header's gear.
    expect(screen.queryByRole('button', { name: 'Edit layout' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Page options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit layout' }));
    expect(screen.getByRole('region', { name: 'Layout customization' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Add Keys' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide Model usage' }));
    expect(order()).toEqual(['chart', 'stats', 'recent_requests', 'providers', 'keys']);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockSavePageLayout).toHaveBeenCalledTimes(1));
    expect(mockSavePageLayout.mock.calls[0]![1].hidden).toEqual(['model_usage']);
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
    expect(order()).toEqual(['chart', 'stats', 'recent_requests', 'providers', 'keys']);
  });

  it('refetches global usage data when an analytics SSE ping lands', async () => {
    render(() => <GlobalOverview />);

    await waitFor(() => expect(apiMocks.getOverview).toHaveBeenCalledTimes(1));
    expect(apiMocks.getAgents).toHaveBeenCalledTimes(1);
    expect(apiMocks.getGlobalProviders).toHaveBeenCalledTimes(1);
    expect(apiMocks.getGlobalProviderUsage).toHaveBeenCalledTimes(1);
    expect(apiMocks.getOverviewProviderUsage).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(apiMocks.getModelUsage).toHaveBeenCalledTimes(1));
    expect(apiMocks.getRecentRequests).toHaveBeenCalledTimes(1);

    sseMocks.bumpAnalytics?.();

    await waitFor(() => expect(apiMocks.getOverview).toHaveBeenCalledTimes(2));
    expect(apiMocks.getAgents).toHaveBeenCalledTimes(2);
    expect(apiMocks.getGlobalProviders).toHaveBeenCalledTimes(1);
    expect(apiMocks.getGlobalProviderUsage).toHaveBeenCalledTimes(2);
    expect(apiMocks.getOverviewProviderUsage).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(apiMocks.getModelUsage).toHaveBeenCalledTimes(2));
    // Recent Requests follows the faster message feed, not the analytics ping.
    expect(apiMocks.getRecentRequests).toHaveBeenCalledTimes(1);
  });

  it('toggles, unselects and selects every series, persisting the choice', async () => {
    const { container, getByTestId } = render(() => <GlobalOverview />);
    // The stored grouping is "provider", so the Requests tab shows status and the
    // usage tabs the providers; open the Tokens tab.
    await waitFor(() => expect(container.querySelector('.chart-card')).not.toBeNull());
    const stats = container.querySelectorAll('.chart-card__stat--clickable');
    fireEvent.click(stats[stats.length - 1]!);
    await waitFor(() =>
      expect(getByTestId('filter-selected').textContent).toBe('anthropic,openai'),
    );
    expect(getByTestId('filter-colors').textContent).toBe('2');
    const stored = () =>
      JSON.parse(
        sessionStorage.getItem(sessionStorage.key(sessionStorage.length - 1)!) ?? 'null',
      ) as string[] | null;

    fireEvent.click(getByTestId('filter-toggle-first'));
    await waitFor(() => expect(getByTestId('filter-selected').textContent).toBe('openai'));
    expect(stored()).toEqual(['openai']);
    fireEvent.click(getByTestId('filter-toggle-first'));
    await waitFor(() =>
      expect(getByTestId('filter-selected').textContent).toBe('anthropic,openai'),
    );
    expect(stored()).toEqual(['openai', 'anthropic']);
    fireEvent.click(getByTestId('filter-unselect-all'));
    expect(stored()).toEqual([]);
    // An empty selection falls back to every series, so the chart never goes blank.
    await waitFor(() =>
      expect(getByTestId('filter-selected').textContent).toBe('anthropic,openai'),
    );
    fireEvent.click(getByTestId('filter-select-all'));
    expect(stored()).toEqual(['anthropic', 'openai']);
  });

  it('charts only the healed and fallback series on the Recovered requests tab', async () => {
    apiMocks.getAutofixTimeseries.mockReturnValue({
      range: '7d',
      by: 'disposition',
      keys: ['success', 'healed', 'failed', 'fallback'],
      buckets: [
        { bucket: '2026-06-04T10:00:00Z', counts: [5, 2, 1, 3] },
        { bucket: '2026-06-04T11:00:00Z', counts: [4, 1] },
      ],
    });
    const { container } = render(() => <GlobalOverview />);
    await waitFor(() => expect(container.querySelector('.chart-card')).not.toBeNull());
    fireEvent.click(container.querySelectorAll('.chart-card__stat--clickable')[1]!);
    await waitFor(() =>
      expect(container.querySelector('.chart-card__stat--active')?.textContent).toContain(
        'Recovered requests',
      ),
    );
  });

  it('groups the Requests tab by request status when nothing is stored', async () => {
    localStorage.removeItem('manifest_global_group');
    const { container } = render(() => <GlobalOverview />);
    await waitFor(() =>
      expect(
        [...container.querySelectorAll('button')].find(
          (b) => b.textContent?.trim() === 'By request status',
        )?.className,
      ).toContain('chart-card__filter-btn--active'),
    );
  });

  it('shows the skeleton on a range change but not on a background ping refetch', async () => {
    const { container, queryByTestId } = render(() => <GlobalOverview />);

    // Wait for the initial load to paint the dashboard (skeleton gone).
    await waitFor(() => expect(container.querySelector('.chart-card')).not.toBeNull());
    expect(queryByTestId('global-overview-skeleton')).toBeNull();

    // A background SSE ping refetch keeps the dashboard in place (no skeleton).
    apiMocks.getOverview.mockReturnValue(new Promise(() => {}));
    sseMocks.bumpAnalytics?.();
    await Promise.resolve();
    expect(queryByTestId('global-overview-skeleton')).toBeNull();
    expect(container.querySelector('.chart-card')).not.toBeNull();

    // A range change swaps in the skeleton while the new range loads.
    const rangeSelect = [...container.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === '365d'),
    ) as HTMLSelectElement;
    rangeSelect.value = '24h';
    fireEvent.change(rangeSelect);
    await waitFor(() => expect(queryByTestId('global-overview-skeleton')).not.toBeNull());
  });

  it('shows the skeleton on a tag-filter change, not the unfiltered numbers', async () => {
    mockSearchParams = createMutable<Record<string, string | undefined>>({});
    const { container, queryByTestId } = render(() => <GlobalOverview />);
    await waitFor(() => expect(container.querySelector('.chart-card')).not.toBeNull());
    expect(queryByTestId('global-overview-skeleton')).toBeNull();

    apiMocks.getOverview.mockReturnValue(new Promise(() => {}));
    mockSearchParams['tag.project'] = 'website';
    await waitFor(() => expect(queryByTestId('global-overview-skeleton')).not.toBeNull());
  });

  it('loads Recent Requests and Model usage without waiting on the overview', async () => {
    apiMocks.getOverview.mockReturnValue(new Promise(() => {}));
    render(() => <GlobalOverview />);

    await waitFor(() => expect(apiMocks.getRecentRequests).toHaveBeenCalledWith('7d', {}));
    expect(apiMocks.getModelUsage).toHaveBeenCalledWith('7d', undefined, {});
  });

  it('refetches Recent Requests on a message ping only', async () => {
    render(() => <GlobalOverview />);
    await waitFor(() => expect(apiMocks.getRecentRequests).toHaveBeenCalledTimes(1));
    expect(apiMocks.getModelUsage).toHaveBeenCalledTimes(1);

    sseMocks.bumpMessage?.();

    await waitFor(() => expect(apiMocks.getRecentRequests).toHaveBeenCalledTimes(2));
    expect(apiMocks.getModelUsage).toHaveBeenCalledTimes(1);
    expect(apiMocks.getOverview).toHaveBeenCalledTimes(1);
  });

  it('shows a panel skeleton until each panel has its own data', async () => {
    let resolveModels: (rows: unknown[]) => void = () => {};
    apiMocks.getModelUsage.mockReturnValue(
      new Promise((resolve) => {
        resolveModels = resolve;
      }),
    );
    const { container, queryAllByTestId, findByText } = render(() => <GlobalOverview />);

    // Recent Requests resolves; Model usage is still loading.
    await waitFor(() => expect(container.querySelector('.chart-card')).not.toBeNull());
    await waitFor(() => expect(queryAllByTestId('panel-rows-skeleton')).toHaveLength(1));

    resolveModels([]);
    await findByText('No model data yet');
    expect(queryAllByTestId('panel-rows-skeleton')).toHaveLength(0);
  });

  it('names the series filter after keys when the Requests tab groups by key', async () => {
    const { container, findByTestId } = render(() => <GlobalOverview />);
    await waitFor(() => expect(container.querySelector('.chart-card')).not.toBeNull());

    const byKey = [...container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'By key',
    ) as HTMLButtonElement;
    fireEvent.click(byKey);

    expect((await findByTestId('filter-noun')).textContent).toBe('keys');
  });

  it('links the key total-requests count to the agent-scoped Requests log', async () => {
    const { container } = render(() => <GlobalOverview />);
    await waitFor(() => {
      const link = [...container.querySelectorAll('a')].find(
        (a) => a.getAttribute('href') === '/messages?agent=demo-agent&range=7d',
      );
      expect(link).toBeDefined();
    });
  });

  it('links the recovered-requests count to the scoped Requests log', async () => {
    const { container } = render(() => <GlobalOverview />);
    const href = '/messages?agent=demo-agent&range=7d&status=ok&trigger=autofix,fallback';
    const link = await waitFor(() => {
      const found = [...container.querySelectorAll('a')].find(
        (candidate) => candidate.getAttribute('href') === href,
      );
      expect(found).toBeDefined();
      return found!;
    });

    expect(link.textContent).toContain('2');
    fireEvent.click(link);
    expect(apiMocks.navigate).toHaveBeenCalledWith(href);
  });

  it('links the connection failed-attempts count to the scoped Requests log', async () => {
    const { container } = render(() => <GlobalOverview />);
    await waitFor(() => {
      const link = [...container.querySelectorAll('a')].find((a) =>
        a.getAttribute('href')?.includes('attempts=has_failed'),
      );
      expect(link).toBeDefined();
      // failed = attempts - succeeded = 3, scoped to the connection + window.
      expect(link!.textContent).toContain('3');
      expect(link!.getAttribute('href')).toBe(
        '/messages?connections=conn-openai&range=7d&attempts=has_failed',
      );
    });
  });

  it('opens the Pro success modal when upgraded=1 is present', async () => {
    const replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    mockSearchParams = { upgraded: '1' };

    try {
      render(() => <GlobalOverview />);

      await waitFor(() => expect(localStorage.getItem('manifest_plan_chosen_u1')).toBe('1'));
      await waitFor(() =>
        expect(document.body.textContent).toContain("You're now on the Pro plan"),
      );

      await waitFor(() => expect(document.querySelector('.modal-backdrop')).not.toBeNull());
      fireEvent.click(document.querySelector('.modal-backdrop')!);

      expect(replaceState).toHaveBeenCalledWith(null, '', '/overview');
    } finally {
      replaceState.mockRestore();
    }
  });
});

const tagSummaries = [
  {
    name: 'project',
    value_count: 2,
    values: [
      { value: 'website', key_count: 0, last_seen_at: '2026-06-04T10:00:00Z' },
      { value: 'mobile-app', key_count: 0, last_seen_at: '2026-06-04T10:00:00Z' },
    ],
  },
  {
    name: 'team',
    value_count: 1,
    values: [{ value: 'growth', key_count: 1, last_seen_at: null }],
  },
];

// Tag-value series arrive prefixed with "v:", so a value named like the
// bucket column ("hour") or like the no-tag key ("__none__") keeps its own series.
const teamTimeseries = {
  agents: ['__none__', 'v:__none__', 'v:growth', 'v:hour'],
  timeseries: [
    { hour: '2026-06-04 10:00:00', __none__: 4, 'v:growth': 14, 'v:hour': 2, 'v:__none__': 1 },
  ],
};
const teamUsageTimeseries = {
  tokenUsage: teamTimeseries,
  messageUsage: teamTimeseries,
  costUsage: teamTimeseries,
};

const buttonByText = (container: HTMLElement, text: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as
    HTMLButtonElement | undefined;
// The "By tag" dropdown (Select is stubbed as a native select in this file).
const tagGroup = (container: HTMLElement) =>
  container.querySelector('[data-testid="tag-group-select"]') as HTMLElement | null;
const tagGroupNames = (container: HTMLElement) =>
  [...(tagGroup(container)?.querySelectorAll('option') ?? [])].map((o) => o.value);

describe('GlobalOverview tags', () => {
  it('sends the tag filters of the URL with every request-data call', async () => {
    mockSearchParams = { 'tag.project': 'website', range: undefined };
    const filters = { project: 'website' };
    const { container } = render(() => <GlobalOverview />);

    await waitFor(() =>
      expect(apiMocks.getOverview).toHaveBeenCalledWith('7d', undefined, true, filters),
    );
    await waitFor(() => expect(apiMocks.getRecentRequests).toHaveBeenCalledWith('7d', filters));
    expect(apiMocks.getModelUsage).toHaveBeenCalledWith('7d', undefined, filters);
    expect(apiMocks.getOverviewAgentUsage).toHaveBeenCalledWith('7d', filters);
    expect(apiMocks.getOverviewProviderUsage).toHaveBeenCalledWith('7d', filters);
    expect(apiMocks.getAutofixStats).toHaveBeenCalledWith('7d', undefined, filters);
    expect(apiMocks.getAutofixTimeseries).toHaveBeenCalledWith(
      '7d',
      'disposition',
      undefined,
      false,
      filters,
    );
    expect(apiMocks.getPerAgentReliability).toHaveBeenCalledWith('7d', filters);
    expect(apiMocks.getPerProviderReliability).toHaveBeenCalledWith('7d', undefined, filters);
    expect(apiMocks.getPerModelReliability).toHaveBeenCalledWith('7d', undefined, filters);
    // The provider connections table keeps its own unfiltered usage (S4-D2).
    expect(apiMocks.getGlobalProviderUsage).toHaveBeenCalledWith();
    await waitFor(() => expect(container.textContent).toContain('project: website'));
  });

  it('clears the tag filters from the tags panel', async () => {
    mockSearchParams = { 'tag.project': 'website' };
    const { findByRole, getByRole } = render(() => <GlobalOverview />);

    fireEvent.click(await findByRole('button', { name: /Filter by tags/ }));
    fireEvent.click(getByRole('button', { name: 'Clear all' }));
    expect(apiMocks.setSearchParams).toHaveBeenCalledWith({ 'tag.project': undefined });
  });

  it('picks several values of one name and writes them as a repeated param', async () => {
    apiMocks.getTags.mockResolvedValue(tagSummaries);
    mockSearchParams = { 'tag.project': 'website' };
    const { findByRole, getByRole } = render(() => <GlobalOverview />);

    fireEvent.click(await findByRole('button', { name: /Filter by tags/ }));
    fireEvent.click(await findByRole('option', { name: 'mobile-app' }));
    expect(apiMocks.setSearchParams).toHaveBeenCalledWith({
      'tag.project': ['website', 'mobile-app'],
    });
    expect(getByRole('option', { name: 'Any project' })).toBeTruthy();
  });

  it('offers a group-by per tag name and fetches the usage grouped by that name', async () => {
    localStorage.setItem('manifest_global_group', 'status');
    apiMocks.getTags.mockResolvedValue(tagSummaries);
    apiMocks.getOverviewAgentUsage.mockImplementation(
      (_range: string, _f: unknown, group?: string) =>
        Promise.resolve(group === 'tag.team' ? teamUsageTimeseries : providerUsageTimeseries),
    );
    const { container, findByTestId } = render(() => <GlobalOverview />);

    await waitFor(() => expect(tagGroup(container)).not.toBeNull());
    expect(buttonByText(container, 'By request status')).toBeDefined();
    expect(buttonByText(container, 'By key')).toBeDefined();
    // One control for every name, not one button per name.
    expect(tagGroupNames(container)).toEqual(expect.arrayContaining(['project', 'team']));
    expect(buttonByText(container, 'By team')).toBeUndefined();
    expect(tagGroup(container)!.className).not.toContain('tag-group-select--active');

    fireEvent.change(tagGroup(container)!.querySelector('select')!, {
      target: { value: 'team' },
    });
    expect(localStorage.getItem('manifest_global_group')).toBe('tag:team');
    await waitFor(() =>
      expect(apiMocks.getOverviewAgentUsage).toHaveBeenCalledWith('7d', {}, 'tag.team'),
    );
    expect((await findByTestId('filter-noun')).textContent).toBe('values');
    await waitFor(() =>
      expect(filterSelectProps?.items).toEqual(['"hour"', '__none__', 'growth', 'no tag']),
    );
    expect(tagGroup(container)!.className).toContain('tag-group-select--active');
  });

  it('labels the folded values "Other" and draws "no tag" and "Other" in neutral greys', async () => {
    localStorage.setItem('manifest_global_group', 'tag:team');
    apiMocks.getTags.mockResolvedValue(tagSummaries);
    const folded = {
      agents: ['__none__', 'v:growth', '__other__'],
      timeseries: [{ hour: '2026-06-04 10:00:00', __none__: 4, 'v:growth': 14, __other__: 9 }],
    };
    apiMocks.getOverviewAgentUsage.mockResolvedValue({
      tokenUsage: folded,
      messageUsage: folded,
      costUsage: folded,
    });
    render(() => <GlobalOverview />);

    await waitFor(() => expect(filterSelectProps?.items).toEqual(['Other', 'growth', 'no tag']));
    expect(filterSelectProps?.colorMap['no tag']).toBe(NO_TAG_COLOR);
    expect(filterSelectProps?.colorMap['Other']).toBe(OTHER_TAG_COLOR);
    expect(filterSelectProps?.colorMap['growth']).not.toBe(OTHER_TAG_COLOR);
  });

  it('offers the tag group-by on the Tokens and Cost tabs next to provider and key', async () => {
    localStorage.setItem('manifest_global_group', 'tag:team');
    apiMocks.getTags.mockResolvedValue(tagSummaries);
    const { container } = render(() => <GlobalOverview />);

    await waitFor(() => expect(container.querySelector('.chart-card')).not.toBeNull());
    const stats = container.querySelectorAll('.chart-card__stat--clickable');
    fireEvent.click(stats[stats.length - 1]!);
    await waitFor(() => expect(buttonByText(container, 'By provider')).toBeDefined());
    expect(tagGroup(container)!.className).toContain('tag-group-select--active');
    expect(apiMocks.getOverviewAgentUsage).toHaveBeenCalledWith('7d', {}, 'tag.team');
  });

  it('falls back to By key when the stored tag name is no longer used', async () => {
    localStorage.setItem('manifest_global_group', 'tag:gone');
    apiMocks.getTags.mockResolvedValue(tagSummaries);
    const { container } = render(() => <GlobalOverview />);

    await waitFor(() =>
      expect(buttonByText(container, 'By key')?.className).toContain(
        'chart-card__filter-btn--active',
      ),
    );
    await waitFor(() => expect(apiMocks.getOverviewAgentUsage).toHaveBeenLastCalledWith('7d', {}));
  });

  it('falls back to By key when the tag list fails to load', async () => {
    localStorage.setItem('manifest_global_group', 'tag:team');
    apiMocks.getTags.mockRejectedValue(new Error('boom'));
    const { container } = render(() => <GlobalOverview />);

    await waitFor(() =>
      expect(buttonByText(container, 'By key')?.className).toContain(
        'chart-card__filter-btn--active',
      ),
    );
    expect(tagGroup(container)).toBeNull();
  });

  it('treats a tag list that is not an array as no tags', async () => {
    localStorage.setItem('manifest_global_group', 'tag:team');
    apiMocks.getTags.mockResolvedValue({ unexpected: true });
    const { container } = render(() => <GlobalOverview />);

    await waitFor(() =>
      expect(buttonByText(container, 'By key')?.className).toContain(
        'chart-card__filter-btn--active',
      ),
    );
  });

  it('shows each key tags in the keys table', async () => {
    apiMocks.getAgents.mockResolvedValue({
      agents: [{ ...agentsResponse.agents[0], tags: { user: 'demo', team: 'growth' } }],
    });
    const { container } = render(() => <GlobalOverview />);

    await waitFor(() => expect(container.textContent).toContain('team: growth'));
    const headers = [...container.querySelectorAll('th')].map((th) => th.textContent);
    expect(headers).toContain('Tags');
    const chips = [...container.querySelectorAll('.tag-chip')].map((c) => c.textContent);
    expect(chips).toEqual(['team: growth', 'user: demo']);
  });

  it.each([
    ['an uppercase name', { 'tag.Team': 'x' }, 'uppercase'],
    ['an empty value', { 'tag.team': '' }, 'team'],
    [
      '21 pairs',
      Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`tag.name${i}`, 'v'])),
      'at most 20 tags, and this one holds 21',
    ],
  ])('makes no call on %s in the URL and says why (LEAD-D15)', async (_case, params, sentence) => {
    mockSearchParams = { range: undefined, ...params };
    const { findByRole, getByText, queryByTestId } = render(() => <GlobalOverview />);

    expect((await findByRole('alert')).textContent).toContain(sentence);
    expect(queryByTestId('global-overview-skeleton')).toBeNull();
    for (const call of [
      apiMocks.getOverview,
      apiMocks.getRecentRequests,
      apiMocks.getModelUsage,
      apiMocks.getOverviewAgentUsage,
      apiMocks.getAutofixStats,
      apiMocks.getAutofixTimeseries,
      apiMocks.getPerAgentReliability,
    ]) {
      expect(call).not.toHaveBeenCalled();
    }
    fireEvent.click(getByText('Clear tag filters'));
    expect(apiMocks.setSearchParams).toHaveBeenCalledWith(
      Object.fromEntries(Object.keys(params).map((key) => [key, undefined])),
    );
  });

  it('shows the sentence of a 400 answer instead of a skeleton (LEAD-D15)', async () => {
    mockSearchParams = { 'tag.project': 'website' };
    apiMocks.getOverview.mockRejectedValue(
      new ApiError(400, JSON.stringify({ message: ['tag filters: The value is too long.'] })),
    );
    const { findByRole, queryByTestId } = render(() => <GlobalOverview />);

    expect((await findByRole('alert')).textContent).toContain(
      'tag filters: The value is too long.',
    );
    expect(queryByTestId('global-overview-skeleton')).toBeNull();
  });

  it('lets a tag chip in the keys table open its tag page, not the key', async () => {
    apiMocks.getAgents.mockResolvedValue({
      agents: [{ ...agentsResponse.agents[0], tags: { team: 'growth' } }],
    });
    const { container } = render(() => <GlobalOverview />);
    await waitFor(() => expect(container.querySelector('a.tag-chip')).not.toBeNull());
    const chip = container.querySelector('a.tag-chip') as HTMLAnchorElement;
    expect(chip.getAttribute('href')).toBe('/tags/team/growth');
    apiMocks.navigate.mockClear();
    chip.addEventListener('click', (event) => event.preventDefault());
    chip.click();
    expect(apiMocks.navigate).not.toHaveBeenCalled();
    (chip.closest('tr')!.querySelector('td') as HTMLElement).click();
    expect(apiMocks.navigate).toHaveBeenCalledWith(
      `/keys/${encodeURIComponent(agentsResponse.agents[0]!.agent_name)}`,
    );
  });
});

describe('GlobalOverview default key (C10)', () => {
  it('asks for the default key once when the account has no key, then refreshes the list', async () => {
    apiMocks.getAgents.mockResolvedValue({ agents: [] });
    apiMocks.ensureDefaultKey.mockResolvedValue({
      agent: { id: 'a1', name: 'default', display_name: 'default', tags: {} },
      apiKey: 'mnfst_new',
    });
    render(() => <GlobalOverview />);
    await waitFor(() => expect(apiMocks.ensureDefaultKey).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(apiMocks.refreshAgents).toHaveBeenCalledTimes(1));
    sseMocks.bumpAgent?.();
    await waitFor(() => expect(apiMocks.getAgents).toHaveBeenCalledTimes(2));
    expect(apiMocks.ensureDefaultKey).toHaveBeenCalledTimes(1);
  });

  it('leaves the list alone when no key was created, and survives a failed call', async () => {
    apiMocks.getAgents.mockResolvedValue({ agents: [] });
    render(() => <GlobalOverview />);
    await waitFor(() => expect(apiMocks.ensureDefaultKey).toHaveBeenCalledTimes(1));
    expect(apiMocks.refreshAgents).not.toHaveBeenCalled();
    cleanup();

    apiMocks.ensureDefaultKey.mockRejectedValue(new Error('down'));
    render(() => <GlobalOverview />);
    await waitFor(() => expect(apiMocks.ensureDefaultKey).toHaveBeenCalledTimes(2));
    expect(apiMocks.refreshAgents).not.toHaveBeenCalled();
  });

  it('does not ask when the account has a key', async () => {
    render(() => <GlobalOverview />);
    await waitFor(() => expect(apiMocks.getOverview).toHaveBeenCalled());
    await waitFor(() => expect(apiMocks.getAgents).toHaveBeenCalled());
    expect(apiMocks.ensureDefaultKey).not.toHaveBeenCalled();
  });
});

describe('GlobalOverview with keys and no provider', () => {
  it('names the only key and links to it', async () => {
    apiMocks.getAgents.mockResolvedValue({
      agents: [{ ...agentsResponse.agents[0], agent_name: 'default', display_name: 'default' }],
    });
    apiMocks.getGlobalProviders.mockResolvedValue({ providers: [] });
    const { findByTestId } = render(() => <GlobalOverview />);
    const line = await findByTestId('only-key');
    expect(line.textContent).toBe('Your key default is ready.');
    expect(line.querySelector('a')!.getAttribute('href')).toBe('/keys/default');
  });

  it('falls back to the key slug and names nothing with several keys', async () => {
    apiMocks.getAgents.mockResolvedValue({
      agents: [{ ...agentsResponse.agents[0], agent_name: 'my key', display_name: '' }],
    });
    apiMocks.getGlobalProviders.mockResolvedValue({ providers: [] });
    const first = render(() => <GlobalOverview />);
    const line = await first.findByTestId('only-key');
    expect(line.textContent).toBe('Your key my key is ready.');
    expect(line.querySelector('a')!.getAttribute('href')).toBe('/keys/my%20key');
    cleanup();

    apiMocks.getAgents.mockResolvedValue({
      agents: [
        agentsResponse.agents[0],
        { ...agentsResponse.agents[0], agent_name: 'other', display_name: 'Other' },
      ],
    });
    const second = render(() => <GlobalOverview />);
    await second.findByText('No providers connected');
    // An account still setting up sees no layout option.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(second.queryByRole('button', { name: 'Page options' })).toBeNull();
    expect(second.queryByTestId('only-key')).toBeNull();
  });
});

describe('GlobalOverview with a provider and no key (LEAD-D21)', () => {
  it('shows "You have no key yet." and opens the New key dialog from its button', async () => {
    apiMocks.getAgents.mockResolvedValue({ agents: [] });
    const { findByTestId, getByText, queryByTestId } = render(() => <GlobalOverview />);
    const empty = await findByTestId('no-key-empty-state');
    expect(empty.textContent).toContain('You have no key yet.');
    expect(queryByTestId('add-agent-modal')).toBeNull();
    fireEvent.click(getByText('New key'));
    expect(queryByTestId('add-agent-modal')).not.toBeNull();
  });

  it('shows no such state once the account has a key', async () => {
    const { findByText, queryByTestId } = render(() => <GlobalOverview />);
    await waitFor(() => expect(apiMocks.getOverview).toHaveBeenCalled());
    await findByText('Overview');
    expect(queryByTestId('no-key-empty-state')).toBeNull();
  });
});

// Platform series arrive like tag-value series: "v:<platform>", and "__none__"
// for the keys that have no platform.
const platformTimeseries = {
  agents: ['__none__', 'v:codex', 'v:retired-platform'],
  timeseries: [
    { hour: '2026-06-04 10:00:00', __none__: 3, 'v:codex': 12, 'v:retired-platform': 1 },
  ],
};
const platformUsageTimeseries = {
  tokenUsage: platformTimeseries,
  messageUsage: platformTimeseries,
  costUsage: platformTimeseries,
};

describe('GlobalOverview platform', () => {
  it('offers By platform before the tag groupings and names the series by platform', async () => {
    localStorage.setItem('manifest_global_group', 'status');
    apiMocks.getTags.mockResolvedValue(tagSummaries);
    apiMocks.getOverviewAgentUsage.mockImplementation(
      (_range: string, _f: unknown, group?: string) =>
        Promise.resolve(group === 'platform' ? platformUsageTimeseries : providerUsageTimeseries),
    );
    const { container, findByTestId } = render(() => <GlobalOverview />);

    await waitFor(() => expect(tagGroup(container)).not.toBeNull());
    const platformButton = buttonByText(container, 'By platform')!;
    expect(
      platformButton.compareDocumentPosition(tagGroup(container)!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(buttonByText(container, 'By platform')!);
    expect(localStorage.getItem('manifest_global_group')).toBe('platform');
    await waitFor(() =>
      expect(apiMocks.getOverviewAgentUsage).toHaveBeenCalledWith('7d', {}, 'platform'),
    );
    expect((await findByTestId('filter-noun')).textContent).toBe('platforms');
    await waitFor(() =>
      expect(filterSelectProps?.items).toEqual(['Codex', 'no platform', 'retired-platform']),
    );
    expect(buttonByText(container, 'By platform')!.className).toContain(
      'chart-card__filter-btn--active',
    );
  });

  it('keeps the stored platform grouping on the Tokens tab', async () => {
    localStorage.setItem('manifest_global_group', 'platform');
    apiMocks.getOverviewAgentUsage.mockResolvedValue(platformUsageTimeseries);
    const { container } = render(() => <GlobalOverview />);

    await waitFor(() => expect(container.querySelector('.chart-card')).not.toBeNull());
    const stats = container.querySelectorAll('.chart-card__stat--clickable');
    fireEvent.click(stats[stats.length - 1]!);
    await waitFor(() => expect(buttonByText(container, 'By provider')).toBeDefined());
    expect(buttonByText(container, 'By platform')!.className).toContain(
      'chart-card__filter-btn--active',
    );
    expect(apiMocks.getOverviewAgentUsage).toHaveBeenCalledWith('7d', {}, 'platform');
  });

  it("offers the keys' platforms in the tag filter and writes a platform param", async () => {
    const { findByRole } = render(() => <GlobalOverview />);

    fireEvent.click(await findByRole('button', { name: /Filter by tags/ }));
    fireEvent.click(await findByRole('option', { name: 'Codex' }));
    expect(apiMocks.setSearchParams).toHaveBeenCalledWith({ platform: 'codex' });
  });

  it('sends the platform filter and keeps every filter on the drill-down links', async () => {
    mockSearchParams = { 'tag.project': 'website', platform: 'codex' };
    const filters = { project: 'website', '@platform': 'codex' };
    const suffix = '&tag.project=website&platform=codex';
    const { container } = render(() => <GlobalOverview />);

    await waitFor(() =>
      expect(apiMocks.getOverview).toHaveBeenCalledWith('7d', undefined, true, filters),
    );
    const hrefs = () => [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    await waitFor(() => expect(hrefs()).toContain(`/messages?range=7d${suffix}`));
    await waitFor(() => expect(hrefs()).toContain(`/messages?agent=demo-agent&range=7d${suffix}`));
    expect(hrefs()).toContain(
      `/messages?agent=demo-agent&range=7d&status=ok&trigger=autofix,fallback${suffix}`,
    );
    const failed = `/messages?connections=conn-openai&range=7d&attempts=has_failed${suffix}`;
    await waitFor(() => expect(hrefs()).toContain(failed));
    fireEvent.click(
      [...container.querySelectorAll('a')].find((a) => a.getAttribute('href') === failed)!,
    );
    expect(apiMocks.navigate).toHaveBeenCalledWith(failed);
    const keyLink = `/messages?agent=demo-agent&range=7d${suffix}`;
    fireEvent.click(
      [...container.querySelectorAll('a')].find((a) => a.getAttribute('href') === keyLink)!,
    );
    expect(apiMocks.navigate).toHaveBeenCalledWith(keyLink);
  });

  it('shows the attempts of each custom provider on its own row', async () => {
    const [openai] = providersResponse.providers;
    const custom = (id: string, name: string) => ({
      ...openai,
      provider: `custom:${id}`,
      display_name: name,
      connections: [{ id: `conn-${id}`, label: 'Default', is_active: true }],
    });
    apiMocks.getGlobalProviders.mockResolvedValue({
      ...providersResponse,
      providers: [custom('good', 'Good gateway'), custom('bad', 'Bad gateway')],
    });
    const row = { auth_type: 'api_key', key_label: 'Default' };
    apiMocks.getPerProviderReliability.mockReturnValueOnce([
      { ...row, provider: 'custom:good', attempts: 100, succeeded: 100 },
      { ...row, provider: 'custom:bad', attempts: 10, succeeded: 0 },
    ]);
    const { findByText } = render(() => <GlobalOverview />);

    const cells = async (name: string) =>
      [...(await findByText(name)).closest('tr')!.querySelectorAll('.rel-col')].map(
        (cell) => cell.textContent,
      );
    await waitFor(async () => expect(await cells('Good gateway')).toEqual(['100', '0', '100.0%']));
    expect(await cells('Bad gateway')).toEqual(['10', '10', '0.0%']);
  });

  it('counts removed connections on one line, and shows them greyed without changing the total', async () => {
    const [openai] = providersResponse.providers;
    apiMocks.getGlobalProviders.mockResolvedValue({
      ...providersResponse,
      providers: [
        { ...openai, connections: [{ id: 'conn-new', label: 'Default', is_active: true }] },
      ],
    });
    const base = { provider: openai.provider, auth_type: openai.auth_type, key_label: 'Default' };
    apiMocks.getPerProviderReliability.mockReturnValue([
      { ...base, connection_id: 'conn-new', attempts: 3, succeeded: 3, failed: 0 },
      {
        ...base,
        connection_id: 'conn-old',
        removed_at: '2026-12-20T10:00:00.000Z',
        attempts: 40,
        succeeded: 30,
        failed: 10,
        cost_usd: 12.5,
      },
    ]);
    const { findByText, container } = render(() => <GlobalOverview />);

    const line = await findByText(/1 removed connection/);
    expect(line.textContent).toBe('1 removed connection · 40 attempts · $12.50');
    // The new connection of the same name does not take the removed one's history.
    const live = () =>
      [...container.querySelectorAll('tbody tr')].find((tr) =>
        tr.textContent?.includes('Connected'),
      )!;
    expect([...live().querySelectorAll('.rel-col')].map((c) => c.textContent)).toEqual([
      '3',
      '0',
      '100.0%',
    ]);
    expect(container.querySelector('.data-table__row--removed')).toBeNull();

    const counted = () =>
      [...container.querySelectorAll('tbody tr')]
        .filter((tr) => tr.className !== 'removed-connections')
        .map((tr) => Number(tr.querySelector('.rel-col')?.textContent ?? 0))
        .filter((n) => !Number.isNaN(n))
        .reduce((sum, n) => sum + n, 0);
    const before = counted() + 40;
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    const removedRow = container.querySelector('.data-table__row--removed')!;
    expect(removedRow.textContent).toContain('Removed Dec 20');
    expect(counted()).toBe(before);

    fireEvent.click(removedRow);
    expect(apiMocks.navigate).toHaveBeenCalledWith('/messages?connections=conn-old&range=7d');
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(container.querySelector('.data-table__row--removed')).toBeNull();
  });

  it('keeps the history on screen once the last connection is removed', async () => {
    const [openai] = providersResponse.providers;
    apiMocks.getGlobalProviders.mockResolvedValue({
      ...providersResponse,
      providers: [
        {
          ...openai,
          connections: [
            {
              id: 'conn-old',
              label: 'Default',
              is_active: false,
              removed_at: '2026-12-20T10:00:00.000Z',
            },
          ],
        },
      ],
    });
    apiMocks.getPerProviderReliability.mockReturnValue([
      {
        provider: openai.provider,
        auth_type: openai.auth_type,
        key_label: 'Default',
        connection_id: 'conn-old',
        removed_at: '2026-12-20T10:00:00.000Z',
        attempts: 5,
        succeeded: 5,
        failed: 0,
      },
    ]);
    const { findByText, queryByText } = render(() => <GlobalOverview />);

    expect((await findByText(/1 removed connection/)).textContent).toBe(
      '1 removed connection · 5 attempts',
    );
    expect(queryByText('No providers connected')).toBeNull();
    expect(queryByText('No connections yet')).not.toBeNull();
    expect(apiMocks.getGlobalProviders).toHaveBeenCalledWith({ includeRemoved: true });
  });

  it('carries the filters on the recovered-requests KPI card', async () => {
    mockSearchParams = { platform: 'codex' };
    apiMocks.getAutofixStats.mockReturnValue({
      success_rate: { value: 0.9, previous: 0.8 },
      errors_remaining: { value: 1, previous: 1 },
      autofix_saves: { value: 2, previous: 1 },
      fallback_saves: { value: 1, previous: 1 },
      total_requests: { value: 20, previous: 10 },
      coverage: { rate: 0.5, previous_rate: 0.5 },
      dispositions: { healed: 2, no_fix_found: 0, resolving: 0, ineffective: 0 },
      needs_attention: [],
    });
    const { findAllByText } = render(() => <GlobalOverview />);

    const card = (await findAllByText('Recovered requests'))
      .map((node) => node.closest('.overview-stat-card'))
      .find(Boolean)!;
    fireEvent.click(card);
    expect(apiMocks.navigate).toHaveBeenCalledWith(
      '/messages?range=7d&status=ok&trigger=autofix,fallback&platform=codex',
    );
  });

  it('shows the error state, then the page once a retry works', async () => {
    apiMocks.getOverview.mockRejectedValueOnce(new Error('overview down'));
    const { findByText, queryByText } = render(() => <GlobalOverview />);
    const retry = await findByText('Try again');
    expect(queryByText('overview down')).not.toBeNull();

    fireEvent.click(retry);
    expect(await findByText('Recent Requests')).toBeDefined();
  });

  it('shows an error in Recent Requests and Model usage when only they fail', async () => {
    apiMocks.getRecentRequests.mockRejectedValue(new Error('requests down'));
    apiMocks.getModelUsage.mockRejectedValue(new Error('usage down'));
    const { findByText } = render(() => <GlobalOverview />);
    expect(await findByText('requests down')).toBeDefined();
    expect(await findByText('usage down')).toBeDefined();
  });
});
