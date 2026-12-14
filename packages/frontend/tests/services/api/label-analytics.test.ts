import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as analytics from '../../../src/services/api/analytics';
import * as messages from '../../../src/services/api/messages';

vi.mock('../../../src/services/toast-store.js', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

function setupFetch(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({}),
    text: async () => '{}',
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Each call uses its own value, so the GET cache never answers for another test. */
let seq = 0;
const nextFilters = () => ({ project: `p${++seq}` });

function urlOf(fetchMock: ReturnType<typeof vi.fn>): URL {
  return new URL(fetchMock.mock.calls[0][0] as string);
}

describe('analytics and messages clients with label filters', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost', pathname: '/' } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const cases: Array<[string, string, (f: Record<string, string>) => Promise<unknown>]> = [
    ['getOverview', '/api/v1/overview', (f) => analytics.getOverview('7d', 'demo', true, f)],
    [
      'getModelUsage',
      '/api/v1/overview/model-usage',
      (f) => analytics.getModelUsage('7d', undefined, f),
    ],
    [
      'getOverviewDetails',
      '/api/v1/overview/details',
      (f) => analytics.getOverviewDetails('7d', 'demo', f),
    ],
    [
      'getOverviewProviderUsage',
      '/api/v1/overview/providers/usage',
      (f) => analytics.getOverviewProviderUsage('7d', f),
    ],
    [
      'getPerProviderTimeseries',
      '/api/v1/overview/per-provider-timeseries',
      (f) => analytics.getPerProviderTimeseries('demo', '7d', f),
    ],
    [
      'getPerProviderMessageTimeseries',
      '/api/v1/overview/per-provider-message-timeseries',
      (f) => analytics.getPerProviderMessageTimeseries('demo', '7d', f),
    ],
    [
      'getPerProviderCostTimeseries',
      '/api/v1/overview/per-provider-cost-timeseries',
      (f) => analytics.getPerProviderCostTimeseries('demo', '7d', f),
    ],
    [
      'getAutofixStats',
      '/api/v1/overview/autofix-stats',
      (f) => analytics.getAutofixStats('7d', 'demo', f),
    ],
    [
      'getAutofixTimeseries',
      '/api/v1/overview/autofix-timeseries',
      (f) => analytics.getAutofixTimeseries('7d', 'disposition', undefined, false, f),
    ],
    [
      'getPerProviderReliability',
      '/api/v1/overview/autofix-per-provider',
      (f) => analytics.getPerProviderReliability('7d', undefined, f),
    ],
    [
      'getPerAgentReliability',
      '/api/v1/overview/autofix-per-agent',
      (f) => analytics.getPerAgentReliability('7d', f),
    ],
    [
      'getPerModelReliability',
      '/api/v1/overview/autofix-per-model',
      (f) => analytics.getPerModelReliability('7d', 'demo', f),
    ],
    ['getRecentRequests', '/api/v1/messages', (f) => messages.getRecentRequests('7d', f)],
    [
      'getMessageFilterOptions',
      '/api/v1/messages/filter-options',
      (f) => messages.getMessageFilterOptions({ range: '7d' }, f),
    ],
  ];

  for (const [name, path, call] of cases) {
    it(`${name} sends each label filter as label.<name>`, async () => {
      const fetchMock = setupFetch();
      const filters = nextFilters();
      await call(filters);
      const url = urlOf(fetchMock);
      expect(url.pathname).toBe(path);
      expect(url.searchParams.get('label.project')).toBe(filters.project);
    });
  }

  const grouped: Array<
    [string, string, (f: Record<string, string>, g?: string) => Promise<unknown>]
  > = [
    [
      'getOverviewAgentUsage',
      '/api/v1/overview/agents/usage',
      (f, g) => analytics.getOverviewAgentUsage('7d', f, g),
    ],
    [
      'getGlobalPerAgentTimeseries',
      '/api/v1/overview/per-agent-timeseries',
      (f, g) => analytics.getGlobalPerAgentTimeseries('7d', f, g),
    ],
    [
      'getGlobalPerAgentMessageTimeseries',
      '/api/v1/overview/per-agent-message-timeseries',
      (f, g) => analytics.getGlobalPerAgentMessageTimeseries('7d', f, g),
    ],
    [
      'getGlobalPerAgentCostTimeseries',
      '/api/v1/overview/per-agent-cost-timeseries',
      (f, g) => analytics.getGlobalPerAgentCostTimeseries('7d', f, g),
    ],
  ];

  for (const [name, path, call] of grouped) {
    it(`${name} sends group_by and the label filters`, async () => {
      const fetchMock = setupFetch();
      const filters = nextFilters();
      await call(filters, 'label.team');
      const url = urlOf(fetchMock);
      expect(url.pathname).toBe(path);
      expect(url.searchParams.get('group_by')).toBe('label.team');
      expect(url.searchParams.get('label.project')).toBe(filters.project);
    });

    it(`${name} omits group_by by default`, async () => {
      const fetchMock = setupFetch();
      await call(nextFilters());
      expect(urlOf(fetchMock).searchParams.has('group_by')).toBe(false);
    });
  }
});
