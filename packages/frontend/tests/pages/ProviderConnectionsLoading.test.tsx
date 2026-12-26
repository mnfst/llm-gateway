import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';

const [analyticsPingSig, setAnalyticsPing] = createSignal(0);

const mocks = vi.hoisted(() => ({
  getGlobalProviders: vi.fn(),
  getProviderUsage: vi.fn(),
}));

vi.mock('@solidjs/meta', () => ({ Title: () => null }));
vi.mock('@solidjs/router', () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [{}, vi.fn()],
}));
vi.mock('../../src/services/api/providers.js', async () => ({
  ...(await vi.importActual<typeof import('../../src/services/api/providers')>(
    '../../src/services/api/providers',
  )),
  getProviders: () => mocks.getGlobalProviders(),
  getProviderUsage: () => mocks.getProviderUsage(),
}));
vi.mock('../../src/services/api.js', () => ({
  getAgents: () => Promise.resolve({ agents: [{ agent_name: 'demo' }] }),
  getProviders: () => Promise.resolve([]),
  getCustomProviders: () => Promise.resolve([]),
}));
vi.mock('../../src/services/api/routing.js', () => ({ renameProviderKey: vi.fn() }));
vi.mock('../../src/services/sse.js', () => ({
  analyticsPing: () => analyticsPingSig(),
  routingPing: () => 0,
}));
vi.mock('../../src/components/ProviderIcon.jsx', () => ({ providerIcon: () => null }));
vi.mock('../../src/components/Sparkline.jsx', () => ({ default: () => null }));

import Byok from '../../src/pages/providers/Byok';
import Subscriptions from '../../src/pages/providers/Subscriptions';

const withConnection = (authType: string) => ({
  providers: [
    {
      provider: 'openai',
      auth_type: authType,
      connection_count: 1,
      connections: [
        {
          id: 'c1',
          label: 'Main account',
          key_prefix: null,
          priority: 0,
          connected_at: '2026-01-01',
          models_fetched_at: null,
          cached_model_count: 1,
          is_active: true,
        },
      ],
      total_models: 1,
    },
  ],
  model_counts: {},
});

const loader = () => screen.queryByRole('status', { name: 'Loading connections' });

describe('provider pages while the connections load', () => {
  let resolveConfig: (value: unknown) => void;

  beforeEach(() => {
    setAnalyticsPing(0);
    mocks.getGlobalProviders.mockReturnValue(
      new Promise((resolve) => {
        resolveConfig = resolve;
      }),
    );
    mocks.getProviderUsage.mockResolvedValue({ providers: [] });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows ten placeholder rows above the supported providers, then the connections', async () => {
    render(() => <Byok />);

    const skeleton = loader()!;
    expect(skeleton.querySelectorAll('tbody tr')).toHaveLength(10);
    expect(skeleton.textContent).toContain('My usage-based connections');
    expect(skeleton.textContent).toContain('Cost (30d)');
    expect(skeleton.querySelectorAll('.overview-stat-card')).toHaveLength(3);
    const supported = screen.getByText('Supported usage-based providers');
    expect(
      skeleton.compareDocumentPosition(supported) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    resolveConfig(withConnection('api_key'));
    await waitFor(() => expect(screen.getByText('Main account')).toBeDefined());
    expect(loader()).toBeNull();
  });

  it('leaves out the cost card and column where the page has none', () => {
    render(() => <Subscriptions />);

    const skeleton = loader()!;
    expect(skeleton.querySelectorAll('.overview-stat-card')).toHaveLength(2);
    expect(skeleton.textContent).not.toContain('Cost');
    for (const row of skeleton.querySelectorAll('tbody tr')) {
      expect(row.children).toHaveLength(skeleton.querySelectorAll('th').length);
    }
  });

  it('goes away when the account has no connection', async () => {
    render(() => <Byok />);
    expect(loader()).not.toBeNull();

    resolveConfig({ providers: [], model_counts: {} });
    await waitFor(() => expect(loader()).toBeNull());
    expect(screen.queryByText('My usage-based connections')).toBeNull();
  });

  it('keeps the connections on screen when live updates refresh the usage', async () => {
    render(() => <Byok />);
    resolveConfig(withConnection('api_key'));
    await waitFor(() => expect(screen.getByText('Main account')).toBeDefined());

    setAnalyticsPing(1);
    await waitFor(() => expect(mocks.getProviderUsage).toHaveBeenCalledTimes(2));
    expect(loader()).toBeNull();
    expect(screen.getByText('Main account')).toBeDefined();
  });
});
