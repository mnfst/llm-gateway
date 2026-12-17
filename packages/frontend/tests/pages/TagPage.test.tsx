import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { DETAIL, SUMMARY, USAGE, mocks, resetMocks } from './tag-page.mocks';

vi.mock('@solidjs/meta', async () => (await import('./tag-page.mocks')).metaMock());
vi.mock('@solidjs/router', async () => (await import('./tag-page.mocks')).routerMock());
vi.mock('../../src/services/api/tags.js', async () =>
  (await import('./tag-page.mocks')).tagsApiMock(),
);
vi.mock('../../src/services/api/analytics.js', async () =>
  (await import('./tag-page.mocks')).analyticsApiMock(),
);
vi.mock('../../src/services/api/messages.js', async () =>
  (await import('./tag-page.mocks')).messagesApiMock(),
);
vi.mock('../../src/services/api/agents.js', async () =>
  (await import('./tag-page.mocks')).agentsApiMock(),
);
vi.mock('../../src/services/plan-store.js', async () =>
  (await import('./tag-page.mocks')).planStoreMock(),
);
vi.mock('../../src/services/model-display.js', async () =>
  (await import('./tag-page.mocks')).modelDisplayMock(),
);
vi.mock('../../src/services/sse.js', async () => (await import('./tag-page.mocks')).sseMock());
vi.mock('../../src/components/UnifiedChartCard.jsx', async () =>
  (await import('./tag-page.mocks')).chartCardMock(),
);
vi.mock('../../src/components/TagLimitsSection.jsx', async () =>
  (await import('./tag-page.mocks')).tagLimitsMock(),
);
// UnifiedChartCard loads the reliability chart lazily; the real one pulls in
// uPlot, which calls matchMedia (absent in jsdom) when it loads.
vi.mock('../../src/components/ReliabilityChart.jsx', () => ({
  default: () => <div data-testid="reliability-chart" />,
}));

vi.mock('../../src/components/MultiAgentTokenChart.jsx', async () =>
  (await import('./tag-page.mocks')).multiAgentChartMock(),
);
vi.mock('../../src/components/MessageTable.jsx', async () =>
  (await import('./tag-page.mocks')).messageTableMock(),
);
vi.mock('../../src/components/Select.jsx', async () =>
  (await import('./tag-page.mocks')).selectMock(),
);

import TagPage, { TAG_PAGE_RANGE_STORAGE_KEY } from '../../src/pages/TagPage';
import { ApiError } from '../../src/services/api/core';

describe('TagPage', () => {
  beforeEach(resetMocks);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the title, the KPIs and the chart of the keys that spend under the tag', async () => {
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('kpi-requests').textContent).toBe('344'));
    expect(screen.getByTestId('tag-page-title').textContent).toBe('project: website');
    expect(screen.getByText('Tag on 2 keys')).toBeDefined();
    expect(screen.getByTestId('kpi-cost').textContent).toBe('4.973235');
    expect(screen.getByTestId('kpi-tokens').textContent).toBe('3115670');
    expect(mocks.getTagValue).toHaveBeenCalledWith('project', 'website');
    expect(mocks.getOverview).toHaveBeenCalledWith('7d', undefined, true, { project: 'website' });
    expect(mocks.getOverviewAgentUsage).toHaveBeenCalledWith('7d', { project: 'website' }, 'key');
    expect(mocks.getRecentRequests).toHaveBeenCalledWith('7d', { project: 'website' });
    await waitFor(() => expect(mocks.chartProps?.agentRequestTimeseries).toBe(USAGE.messageUsage));
    expect(mocks.chartProps?.agentCostTimeseries).toBe(USAGE.costUsage);
    expect(mocks.chartProps?.agentTimeseries).toBe(USAGE.tokenUsage);
    expect(mocks.chartProps?.colorMap).toEqual({ 'demo-agent': '#111111', 'web bot': '#222222' });
    expect(screen.getByText('By key')).toBeDefined();
    expect(screen.getByTestId('tag-limits-mock').textContent).toBe('project=website');
  });

  it('shows a skeleton, not zeros, until the numbers arrive', async () => {
    let resolve!: (value: unknown) => void;
    mocks.getOverview.mockReturnValue(new Promise((r) => (resolve = r)));
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('tag-chart-skeleton')).toBeDefined());
    expect(screen.queryByTestId('chart')).toBeNull();
    expect(screen.queryByTestId('kpi-requests')).toBeNull();
    resolve(SUMMARY);
    await waitFor(() => expect(screen.getByTestId('kpi-requests').textContent).toBe('344'));
    expect(screen.queryByTestId('tag-chart-skeleton')).toBeNull();
  });

  it("shows the skeleton, not the previous range's numbers, while a new range loads", async () => {
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('kpi-requests').textContent).toBe('344'));
    let resolve!: (value: unknown) => void;
    mocks.getOverview.mockReturnValue(new Promise((r) => (resolve = r)));
    fireEvent.change(screen.getByTestId('range'), { target: { value: '24h' } });
    await waitFor(() => expect(screen.getByTestId('tag-chart-skeleton')).toBeDefined());
    expect(screen.queryByTestId('kpi-requests')).toBeNull();
    resolve({ ...SUMMARY, summary: { ...SUMMARY.summary, messages: { value: 12, trend_pct: 0 } } });
    await waitFor(() => expect(screen.getByTestId('kpi-requests').textContent).toBe('12'));
  });

  it("never draws the previous range's series next to the new range's numbers", async () => {
    render(() => <TagPage />);
    await waitFor(() => expect(mocks.chartProps?.agentRequestTimeseries).toBe(USAGE.messageUsage));
    let resolve!: (value: unknown) => void;
    mocks.getOverviewAgentUsage.mockReturnValue(new Promise((r) => (resolve = r)));
    fireEvent.change(screen.getByTestId('range'), { target: { value: '24h' } });
    await waitFor(() =>
      expect(mocks.getOverview).toHaveBeenCalledWith('24h', undefined, true, {
        project: 'website',
      }),
    );
    await waitFor(() => expect(screen.getByTestId('kpi-requests')).toBeDefined());
    expect(mocks.chartProps?.agentRequestTimeseries).toBeUndefined();
    resolve(USAGE);
    await waitFor(() => expect(mocks.chartProps?.agentRequestTimeseries).toBe(USAGE.messageUsage));
  });

  it('lists the keys that carry the tag, each linking to its key', async () => {
    const { container } = render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('tag-page-keys')).toBeDefined());
    const links = [...container.querySelectorAll('a.tag-page__key-link')];
    expect(links.map((a) => a.textContent)).toEqual(['demo-agent', 'Web bot']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/keys/demo-agent',
      '/keys/web%20bot',
    ]);
    const chips = [...container.querySelectorAll('[data-testid="tag-page-keys"] a.tag-chip')];
    expect(chips.map((a) => a.getAttribute('href'))).toContain('/tags/team/growth');
  });

  it('shows each key with its tool icon, and the generic key icon without a tool', async () => {
    const { container } = render(() => <TagPage />);
    await waitFor(() => {
      const icons = [...container.querySelectorAll('a.tag-page__key-link img')].map((img) =>
        img.getAttribute('src'),
      );
      expect(icons[0]).not.toBe('/icons/key.svg');
      expect(icons[1]).toBe('/icons/key.svg');
    });
    // The recent requests table gets the same lookup, so its key column has icons too.
    await waitFor(() => expect(mocks.tableProps).not.toBeNull());
    const lookup = mocks.tableProps!.agentPlatformLookup as (name: string) => unknown;
    expect(lookup('demo-agent')).toEqual({ platform: 'openclaw', category: 'personal' });
    expect(lookup('unknown')).toBeUndefined();
  });

  it('keeps working when the key list fails to load', async () => {
    mocks.getAgents.mockRejectedValue(new Error('down'));
    const { container } = render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('tag-page-keys')).toBeDefined());
    await waitFor(() =>
      expect(
        [...container.querySelectorAll('a.tag-page__key-link img')].every(
          (img) => img.getAttribute('src') === '/icons/key.svg',
        ),
      ).toBe(true),
    );
  });

  it('reads a key list without an agents field as empty', async () => {
    mocks.getAgents.mockResolvedValue(null);
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('tag-page-keys')).toBeDefined());
  });

  it('lists the recent requests, with "View more" and each row opening the filtered log', async () => {
    const { container } = render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('recent-table').textContent).toBe('2 rows'));
    expect(container.querySelector('a.view-more-link')?.getAttribute('href')).toBe(
      '/messages?tag.project=website',
    );
    (mocks.tableProps!.onRowSelect as (id: string) => void)('r 1');
    expect(mocks.navigate).toHaveBeenCalledWith('/messages?tag.project=website&request=r%201');
    expect(mocks.tableProps!.columns).toContain('agent');
  });

  it('decodes a value that travelled percent-encoded in the URL', async () => {
    mocks.params = { tagName: 'odd', tagValue: 'b%20c%2Fd%20100%25' };
    mocks.getTagValue.mockResolvedValue({ ...DETAIL, name: 'odd', value: 'b c/d 100%' });
    const { container } = render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('kpi-requests')).toBeDefined());
    expect(mocks.getTagValue).toHaveBeenCalledWith('odd', 'b c/d 100%');
    expect(mocks.getOverview).toHaveBeenCalledWith('7d', undefined, true, { odd: 'b c/d 100%' });
    expect(screen.getByTestId('tag-page-title').textContent).toBe('odd: b c/d 100%');
    expect(container.querySelector('a.view-more-link')?.getAttribute('href')).toBe(
      '/messages?tag.odd=b+c%2Fd+100%25',
    );
  });

  it('says when no key carries the tag', async () => {
    mocks.getTagValue.mockResolvedValue({
      ...DETAIL,
      name: 'ticket',
      value: 't-99',
      key_count: 0,
      keys: [],
    });
    mocks.params = { tagName: 'ticket', tagValue: 't-99' };
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('tag-page-no-keys')).toBeDefined());
    expect(screen.getByTestId('tag-page-no-keys').textContent).toBe(
      'No key carries ticket: t-99 anymore. Its past requests keep it.',
    );
    expect(screen.getByText('Tag on no key')).toBeDefined();
    expect(screen.queryByText(/header/i)).toBeNull();
  });

  it('says "1 key" for a tag one key carries', async () => {
    mocks.getTagValue.mockResolvedValue({ ...DETAIL, key_count: 1, keys: [DETAIL.keys[0]] });
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByText('Tag on 1 key')).toBeDefined());
  });

  it('refreshes the keys when a key changes', async () => {
    render(() => <TagPage />);
    await waitFor(() => expect(mocks.getTagValue).toHaveBeenCalledTimes(1));
    mocks.bumpAgent!();
    await waitFor(() => expect(mocks.getTagValue).toHaveBeenCalledTimes(2));
  });

  it('shows a placeholder for a detail that belongs to another pair', async () => {
    const [value] = createSignal('website');
    mocks.params = {
      tagName: 'project',
      get tagValue() {
        return value();
      },
    } as unknown as Record<string, string>;
    mocks.getTagValue.mockResolvedValue({ ...DETAIL, value: 'something-else' });
    const { container } = render(() => <TagPage />);
    await waitFor(() => expect(container.querySelector('.tag-page__loading')).not.toBeNull());
    expect(mocks.getOverview).not.toHaveBeenCalled();
  });
});
