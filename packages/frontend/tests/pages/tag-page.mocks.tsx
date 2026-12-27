import { vi } from 'vitest';

/** Shared state of the TagPage tests' mocks (see the vi.mock calls in each file). */
export const mocks = {
  params: { tagName: 'project', tagValue: 'website' } as Record<string, string>,
  navigate: vi.fn(),
  getTagValue: vi.fn(),
  getOverview: vi.fn(),
  getOverviewAgentUsage: vi.fn(),
  getRecentRequests: vi.fn(),
  getAgents: vi.fn(),
  freePlan: false,
  chartProps: null as Record<string, unknown> | null,
  tableProps: null as Record<string, unknown> | null,
  bumpAgent: undefined as undefined | (() => void),
};

export const metaMock = () => ({
  Title: (props: { children: unknown }) => <title>{props.children}</title>,
  Meta: (props: { content: string }) => <meta name="description" content={props.content} />,
});
export const routerMock = () => ({
  A: (props: { href: string; children: unknown; class?: string }) => (
    <a href={props.href} class={props.class}>
      {props.children}
    </a>
  ),
  useNavigate: () => mocks.navigate,
  useParams: () => mocks.params,
});
export const tagsApiMock = () => ({
  getTagValue: (...args: unknown[]) => mocks.getTagValue(...args),
});
export const analyticsApiMock = () => ({
  getOverview: (...args: unknown[]) => mocks.getOverview(...args),
  getOverviewAgentUsage: (...args: unknown[]) => mocks.getOverviewAgentUsage(...args),
});
export const messagesApiMock = () => ({
  getRecentRequests: (...args: unknown[]) => mocks.getRecentRequests(...args),
});
export const agentsApiMock = () => ({ getAgents: mocks.getAgents });
export const planStoreMock = () => ({ isFreePlan: () => mocks.freePlan });
export const modelDisplayMock = () => ({ preloadModelDisplayNames: vi.fn() });
export const sseMock = async () => {
  const { createSignal: signal } = await import('solid-js');
  const [agent, setAgent] = signal(0);
  mocks.bumpAgent = () => setAgent((n) => n + 1);
  return { agentPing: agent, analyticsPing: () => 0, messagePing: () => 0 };
};
export const chartCardMock = () => ({
  default: (props: Record<string, unknown>) => {
    mocks.chartProps = props;
    // Read every prop, as the real card does.
    const all = () => Object.keys(props).map((key) => props[key]);
    return (
      <div data-testid="chart">
        <span data-testid="kpi-requests">{String(props.requestsValue)}</span>
        <span data-testid="kpi-cost">{String(props.costValue)}</span>
        <span data-testid="kpi-tokens">{String(props.tokensValue)}</span>
        {props.seriesFilters as Element}
        <span data-testid="chart-props">{all().length}</span>
      </div>
    );
  },
});
export const tagLimitsMock = () => ({
  default: (props: { tagName: string; tagValue: string }) => (
    <div data-testid="tag-limits-mock">
      {props.tagName}={props.tagValue}
    </div>
  ),
});
export const multiAgentChartMock = () => ({
  AGENT_COLORS: ['#111111', '#222222'],
});
export const messageTableMock = () => ({
  default: (props: Record<string, unknown>) => {
    mocks.tableProps = props;
    (props.customProviderName as () => unknown)();
    return <div data-testid="recent-table">{(props.items as unknown[]).length} rows</div>;
  },
});
export const selectMock = () => ({
  default: (props: {
    value: string;
    onChange: (value: string) => void;
    options: Array<{ value: string; disabled?: boolean }>;
  }) => (
    <select
      data-testid="range"
      value={props.value}
      onChange={(e) => props.onChange(e.currentTarget.value)}
    >
      {props.options.map((option) => (
        <option value={option.value} disabled={option.disabled}>
          {option.value}
        </option>
      ))}
    </select>
  ),
});

export const DETAIL = {
  name: 'project',
  value: 'website',
  key_count: 2,
  keys: [
    {
      agent_name: 'demo-agent',
      display_name: null,
      tags: { project: 'website', team: 'growth' },
    },
    { agent_name: 'web bot', display_name: 'Web bot', tags: { project: 'website' } },
  ],
  first_seen_at: '2026-12-01T00:00:00.000Z',
  last_seen_at: '2026-12-15T10:00:00.000Z',
};
export const SUMMARY = {
  summary: {
    messages: { value: 344, trend_pct: 5 },
    tokens_today: { value: 3115670, trend_pct: 0 },
    cost_today: { value: 4.973235, trend_pct: -2 },
  },
};
const series = (agents: string[]) => ({ agents, timeseries: [] });
export const USAGE = {
  tokenUsage: series(['demo-agent']),
  messageUsage: series(['web bot', 'demo-agent']),
  costUsage: series(['demo-agent']),
};

/** A pair two keys carry, with usage and recent requests, on a paid plan. */
export function resetMocks(): void {
  mocks.params = { tagName: 'project', tagValue: 'website' };
  mocks.freePlan = false;
  mocks.chartProps = null;
  mocks.tableProps = null;
  mocks.navigate.mockReset();
  mocks.getTagValue.mockReset().mockResolvedValue(DETAIL);
  mocks.getOverview.mockReset().mockResolvedValue(SUMMARY);
  mocks.getOverviewAgentUsage.mockReset().mockResolvedValue(USAGE);
  mocks.getRecentRequests.mockReset().mockResolvedValue({ items: [{ id: 'r1' }, { id: 'r2' }] });
  mocks.getAgents.mockReset().mockResolvedValue({
    agents: [
      { agent_name: 'demo-agent', agent_platform: 'openclaw', agent_category: 'personal' },
      { agent_name: 'web bot', agent_platform: null, agent_category: null },
    ],
  });
  localStorage.clear();
}
