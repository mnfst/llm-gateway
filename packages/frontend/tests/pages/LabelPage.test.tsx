import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@solidjs/testing-library';
import { Suspense } from 'solid-js';

const mocks = vi.hoisted(() => ({
  params: { labelName: 'project', labelValue: 'website' } as Record<string, string>,
  navigate: vi.fn(),
  getLabelValue: vi.fn(),
  getOverview: vi.fn(),
  getOverviewAgentUsage: vi.fn(),
  getRecentRequests: vi.fn(),
}));

vi.mock('@solidjs/meta', () => ({
  Title: (props: { children: unknown }) => <title>{props.children}</title>,
  Meta: () => null,
}));
vi.mock('@solidjs/router', () => ({
  A: (props: { href: string; children: unknown; class?: string }) => (
    <a href={props.href} class={props.class}>
      {props.children}
    </a>
  ),
  useNavigate: () => mocks.navigate,
  useParams: () => mocks.params,
}));
vi.mock('../../src/services/api/labels.js', () => ({
  getLabelValue: (...args: unknown[]) => mocks.getLabelValue(...args),
}));
vi.mock('../../src/services/api/analytics.js', () => ({
  RECOVERED_REQUESTS_TOOLTIP: 'r',
  getOverview: (...args: unknown[]) => mocks.getOverview(...args),
  getOverviewAgentUsage: (...args: unknown[]) => mocks.getOverviewAgentUsage(...args),
}));
vi.mock('../../src/services/api/messages.js', () => ({
  getRecentRequests: (...args: unknown[]) => mocks.getRecentRequests(...args),
}));

vi.mock('../../src/components/MultiAgentTokenChart.jsx', () => ({
  AGENT_COLORS: ['#111', '#222'],
  default: () => <div data-testid="chart" />,
}));
vi.mock('../../src/components/ReliabilityChart.jsx', () => ({ default: () => null }));

import LabelPage from '../../src/pages/LabelPage';

describe('LabelPage', () => {
  beforeEach(() => {
    mocks.getLabelValue.mockResolvedValue({
      name: 'project', value: 'website', key_count: 1,
      keys: [{ agent_name: 'demo-agent', display_name: null, labels: { project: 'website' } }],
      first_seen_at: null, last_seen_at: '2026-12-15T10:00:00Z',
    });
    mocks.getOverview.mockResolvedValue({ summary: { messages: { value: 3, trend_pct: 0 }, tokens_today: { value: 10, trend_pct: 0 }, cost_today: { value: 1.5, trend_pct: 0 } } });
    mocks.getOverviewAgentUsage.mockResolvedValue({ tokenUsage: { agents: [], timeseries: [] }, messageUsage: { agents: [], timeseries: [] }, costUsage: { agents: [], timeseries: [] } });
    mocks.getRecentRequests.mockResolvedValue({ items: [] });
  });

  it('renders', async () => {
    const { container } = render(() => <Suspense fallback={<p>susp</p>}><LabelPage /></Suspense>);
    await waitFor(() => expect(container.textContent).toContain('demo-agent'), { timeout: 3000 });
  });
});
