import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';

const mocks = vi.hoisted(() => ({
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
}));

vi.mock('@solidjs/meta', () => ({
  Title: (props: { children: unknown }) => <title>{props.children}</title>,
  Meta: (props: { content: string }) => <meta name="description" content={props.content} />,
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
vi.mock('../../src/services/api/tags.js', () => ({
  getTagValue: (...args: unknown[]) => mocks.getTagValue(...args),
}));
vi.mock('../../src/services/api/analytics.js', () => ({
  getOverview: (...args: unknown[]) => mocks.getOverview(...args),
  getOverviewAgentUsage: (...args: unknown[]) => mocks.getOverviewAgentUsage(...args),
}));
vi.mock('../../src/services/api/messages.js', () => ({
  getRecentRequests: (...args: unknown[]) => mocks.getRecentRequests(...args),
}));
vi.mock('../../src/services/api/agents.js', () => ({ getAgents: mocks.getAgents }));
vi.mock('../../src/services/plan-store.js', () => ({ isFreePlan: () => mocks.freePlan }));
vi.mock('../../src/services/model-display.js', () => ({ preloadModelDisplayNames: vi.fn() }));
vi.mock('../../src/services/sse.js', async () => {
  const { createSignal: signal } = await import('solid-js');
  const [agent, setAgent] = signal(0);
  mocks.bumpAgent = () => setAgent((n) => n + 1);
  return { agentPing: agent, analyticsPing: () => 0, messagePing: () => 0 };
});
vi.mock('../../src/components/UnifiedChartCard.jsx', () => ({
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
}));
vi.mock('../../src/components/TagLimitsSection.jsx', () => ({
  default: (props: { tagName: string; tagValue: string }) => (
    <div data-testid="tag-limits-mock">
      {props.tagName}={props.tagValue}
    </div>
  ),
}));
vi.mock('../../src/components/MultiAgentTokenChart.jsx', () => ({
  AGENT_COLORS: ['#111111', '#222222'],
}));
vi.mock('../../src/components/MessageTable.jsx', () => ({
  default: (props: Record<string, unknown>) => {
    mocks.tableProps = props;
    (props.customProviderName as () => unknown)();
    return <div data-testid="recent-table">{(props.items as unknown[]).length} rows</div>;
  },
}));
vi.mock('../../src/components/Select.jsx', () => ({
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
}));

import TagPage, { TAG_PAGE_RANGE_STORAGE_KEY } from '../../src/pages/TagPage';
import { ApiError } from '../../src/services/api/core';

const DETAIL = {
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
const SUMMARY = {
  summary: {
    messages: { value: 344, trend_pct: 5 },
    tokens_today: { value: 3115670, trend_pct: 0 },
    cost_today: { value: 4.973235, trend_pct: -2 },
  },
};
const series = (agents: string[]) => ({ agents, timeseries: [] });
const USAGE = {
  tokenUsage: series(['demo-agent']),
  messageUsage: series(['web bot', 'demo-agent']),
  costUsage: series(['demo-agent']),
};

describe('TagPage', () => {
  beforeEach(() => {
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
  });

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

  it('refuses a value with a comma, which no filter can hold, and makes no call', async () => {
    mocks.params = { tagName: 'odd', tagValue: 'a%2Cb' };
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('tag-page-invalid')).toBeDefined());
    expect(screen.getByTestId('tag-page-invalid').textContent).toContain('comma');
    expect(mocks.getTagValue).not.toHaveBeenCalled();
  });

  it('shows the 404 state when nothing uses the pair, and loads no analytics', async () => {
    mocks.getTagValue.mockResolvedValue(null);
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('tag-page-not-found')).toBeDefined());
    expect(screen.getByText('No request or key uses project: website yet.')).toBeDefined();
    expect(mocks.getOverview).not.toHaveBeenCalled();
    expect(mocks.getRecentRequests).not.toHaveBeenCalled();
    expect(screen.queryByTestId('range')).toBeNull();
    expect(screen.queryByTestId('tag-limits-mock')).toBeNull();
  });

  it('shows the 404 state for a URL segment that is not valid percent-encoding', async () => {
    mocks.params = { tagName: 'project', tagValue: '%E0%A4%A' };
    render(() => <TagPage />);
    expect(screen.getByTestId('tag-page-not-found')).toBeDefined();
    expect(screen.getByTestId('tag-page-title').textContent).toBe('Tag');
    expect(mocks.getTagValue).not.toHaveBeenCalled();
  });

  it.each([
    ['Project', 'x', 'The tag name "Project" has uppercase letters, use lowercase.', 'Project: x'],
    ['my%20project', 'x', 'The tag name "my project" contains a space.', 'my project: x'],
    ['__proto__', 'x', 'The tag name "__proto__" is reserved.', '__proto__: x'],
    ['project', 'v'.repeat(101), 'The value of "project" is longer than 100 characters.', null],
  ])(
    'refuses the invalid pair %s: %s without any API call (LEAD-D16)',
    async (tagName, tagValue, sentence, heading) => {
      mocks.params = { tagName, tagValue };
      const { container } = render(() => <TagPage />);
      expect(screen.getByTestId('tag-page-invalid')).toBeDefined();
      expect(screen.getByText(sentence)).toBeDefined();
      expect(
        container.querySelector('[data-testid="tag-page-invalid"] a')?.getAttribute('href'),
      ).toBe('/overview');
      if (heading) expect(screen.getByTestId('tag-page-title').textContent).toBe(heading);
      expect(screen.queryByTestId('tag-page-not-found')).toBeNull();
      expect(screen.queryByText('Try again')).toBeNull();
      expect(screen.queryByTestId('range')).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(mocks.getTagValue).not.toHaveBeenCalled();
      expect(mocks.getOverview).not.toHaveBeenCalled();
      expect(mocks.getOverviewAgentUsage).not.toHaveBeenCalled();
      expect(mocks.getRecentRequests).not.toHaveBeenCalled();
    },
  );

  it("shows the API's sentence when the pair cannot be read", async () => {
    mocks.getTagValue.mockRejectedValue(
      new ApiError(500, '{"message":"The tag index is not reachable."}'),
    );
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByText('The tag index is not reachable.')).toBeDefined());
    fireEvent.click(screen.getByText('Try again'));
    await waitFor(() => expect(mocks.getTagValue).toHaveBeenCalledTimes(2));
  });

  it('shows the sentence of a 400 answer for the pair in place of the page (LEAD-D15)', async () => {
    mocks.getTagValue.mockRejectedValue(
      new ApiError(400, '{"message":["tag filters: The value is too long."]}'),
    );
    render(() => <TagPage />);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'tag filters: The value is too long.',
    );
    expect(screen.queryByText('Try again')).toBeNull();
    expect(mocks.getOverview).not.toHaveBeenCalled();
  });

  it('shows the sentence of a 400 answer from the analytics in place of the page', async () => {
    mocks.getTagValue.mockResolvedValue(DETAIL);
    mocks.getOverview.mockRejectedValue(
      new ApiError(400, '{"message":"tag filters: The value is too long."}'),
    );
    render(() => <TagPage />);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'tag filters: The value is too long.',
    );
  });

  it('shows a JSON body without a message as it is', async () => {
    mocks.getTagValue.mockRejectedValue(new ApiError(500, '{"statusCode":500}'));
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByText('{"statusCode":500}')).toBeDefined());
  });

  it('shows a raw error text that is not JSON as it is', async () => {
    mocks.getTagValue.mockResolvedValue(DETAIL);
    mocks.getOverview.mockRejectedValue(new Error('upstream exploded'));
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByText('upstream exploded')).toBeDefined());
  });

  it('keeps the page up when the usage and recent requests fail', async () => {
    mocks.getOverviewAgentUsage.mockRejectedValue(new Error('usage failed'));
    mocks.getRecentRequests.mockRejectedValue(new Error('recent failed'));
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('kpi-requests').textContent).toBe('344'));
    await waitFor(() => expect(mocks.chartProps?.colorMap).toEqual({}));
    expect(screen.queryByTestId('recent-table')).toBeNull();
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

  it('reloads every number for a new range and remembers it', async () => {
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('range')).toBeDefined());
    fireEvent.change(screen.getByTestId('range'), { target: { value: '24h' } });
    await waitFor(() =>
      expect(mocks.getOverview).toHaveBeenCalledWith('24h', undefined, true, {
        project: 'website',
      }),
    );
    expect(mocks.getOverviewAgentUsage).toHaveBeenCalledWith('24h', { project: 'website' }, 'key');
    expect(mocks.getRecentRequests).toHaveBeenCalledWith('24h', { project: 'website' });
    expect(localStorage.getItem(TAG_PAGE_RANGE_STORAGE_KEY)).toBe('24h');
  });

  it('opens in the range stored by the Overview', async () => {
    localStorage.setItem(TAG_PAGE_RANGE_STORAGE_KEY, '30d');
    render(() => <TagPage />);
    await waitFor(() =>
      expect(mocks.getOverview).toHaveBeenCalledWith('30d', undefined, true, {
        project: 'website',
      }),
    );
  });

  it('ignores a stored range it does not know', async () => {
    localStorage.setItem(TAG_PAGE_RANGE_STORAGE_KEY, '2y');
    render(() => <TagPage />);
    await waitFor(() =>
      expect(mocks.getOverview).toHaveBeenCalledWith('7d', undefined, true, {
        project: 'website',
      }),
    );
  });

  it('locks the Pro ranges on the Free plan', async () => {
    mocks.freePlan = true;
    localStorage.setItem(TAG_PAGE_RANGE_STORAGE_KEY, '30d');
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('range')).toBeDefined());
    expect(mocks.getOverview).toHaveBeenCalledWith('7d', undefined, true, { project: 'website' });
    const disabled = [...screen.getByTestId('range').querySelectorAll('option')]
      .filter((option) => option.disabled)
      .map((option) => option.value);
    expect(disabled).toEqual(['30d', '90d', '365d']);
    fireEvent.change(screen.getByTestId('range'), { target: { value: '90d' } });
    expect(localStorage.getItem(TAG_PAGE_RANGE_STORAGE_KEY)).toBe('30d');
  });

  it('still works when the browser blocks storage', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(() => <TagPage />);
    await waitFor(() => expect(screen.getByTestId('range')).toBeDefined());
    fireEvent.change(screen.getByTestId('range'), { target: { value: '24h' } });
    await waitFor(() =>
      expect(mocks.getOverview).toHaveBeenCalledWith('24h', undefined, true, {
        project: 'website',
      }),
    );
    expect(setItem).toHaveBeenCalled();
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
