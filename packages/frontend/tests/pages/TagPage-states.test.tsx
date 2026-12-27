// @vitest-environment jsdom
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

describe('TagPage: missing pairs, errors and ranges', () => {
  beforeEach(resetMocks);

  afterEach(() => {
    vi.restoreAllMocks();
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
});
