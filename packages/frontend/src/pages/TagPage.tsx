import { Meta, Title } from '@solidjs/meta';
import { A, useNavigate, useParams } from '@solidjs/router';
import { createMemo, createResource, createSignal, Show, type Component } from 'solid-js';
import { formatTag, validateTagFilters, type Tags } from 'manifest-shared';
import UnifiedChartCard, { type ChartTab } from '../components/UnifiedChartCard.jsx';
import { AGENT_COLORS } from '../components/MultiAgentTokenChart.jsx';
import ErrorState from '../components/ErrorState.jsx';
import MessageTable from '../components/MessageTable.jsx';
import Select from '../components/Select.jsx';
import TagLimitsSection from '../components/TagLimitsSection.jsx';
import { type MessageRow } from '../components/message-table-types.js';
import {
  InvalidTag,
  PRO_RANGES,
  RECENT_COLUMNS,
  TAG_PAGE_RANGE_STORAGE_KEY,
  TagNotFound,
  TagPageKeys,
  errorMessage,
  loadRange,
  rangeOptionsFor,
  type OverviewSummary,
  type UsageSeries,
} from '../components/TagPageParts.jsx';
import { getOverview, getOverviewAgentUsage } from '../services/api/analytics.js';
import { getRecentRequests } from '../services/api/messages.js';
import { createKeyPlatformLookup } from '../services/key-platforms.js';
import { getTagValue, type TagPairDetail } from '../services/api/tags.js';
import { toggleScrollFade } from '../services/scroll-fade.js';
import { createTagFilterGuard } from '../services/tag-filter-guard.js';
import { tagRequestsHref, readTagPagePair } from '../services/tag-filters.js';
import { preloadModelDisplayNames } from '../services/model-display.js';
import { usePlanRangeLock } from '../services/plan-range-lock.js';
import { agentPing, analyticsPing, messagePing } from '../services/sse.js';
import '../styles/overview.css';
import '../styles/charts.css';
import '../styles/analytics-overview.css';
import '../styles/routing.css';
import '../styles/tags.css';

/**
 * The page of one tag value, /tags/<name>/<value>: its spend, requests and
 * tokens over the range, a chart of the keys that spend under it, its recent
 * requests, and the keys that carry it. Every number comes from the same
 * endpoints as the Overview, filtered on `tag.<name>=<value>`.
 */
const TagPage: Component = () => {
  const params = useParams<{ tagName: string; tagValue: string }>();
  const navigate = useNavigate();
  preloadModelDisplayNames();

  // The pair as the URL spells it, then checked with the shared validator before
  // any call (LEAD-D16): an invalid pair makes no request and says why.
  const urlPair = createMemo(() => readTagPagePair(params.tagName, params.tagValue));
  const pairProblem = createMemo(() => {
    const pair = urlPair();
    return pair ? validateTagFilters({ [pair.name]: pair.value }, 1) : null;
  });
  const tagPair = createMemo(() => (pairProblem() ? null : urlPair()));
  const tagFilters = createMemo<Tags>(() => {
    const pair = tagPair();
    return pair ? { [pair.name]: pair.value } : {};
  });
  const title = () => {
    const pair = urlPair();
    return pair ? formatTag(pair.name, pair.value) : 'Tag';
  };

  const [range, setRangeRaw] = createSignal(loadRange());
  const { isProRangeLocked, effectiveRange } = usePlanRangeLock(range, PRO_RANGES, '7d');
  const setRange = (next: string) => {
    if (isProRangeLocked(next)) return;
    setRangeRaw(next);
    try {
      localStorage.setItem(TAG_PAGE_RANGE_STORAGE_KEY, next);
    } catch {
      /* storage blocked: keep the choice for this page only */
    }
  };
  const rangeOptions = () => rangeOptionsFor(isProRangeLocked);

  // S4's tag filter guard (LEAD-D15): no call goes out while the pair is
  // invalid, and a 400 answer shows its sentence in place of the data.
  const guard = createTagFilterGuard(pairProblem, () => `${title()}|${effectiveRange()}`);

  // The pair itself: its keys, and whether anything uses it (404 → null).
  const [detail, { refetch: refetchDetail }] = createResource(
    ...guard.args(
      () => {
        const pair = tagPair();
        return pair ? { ...pair, _agentPing: agentPing(), _messagePing: messagePing() } : false;
      },
      (pair): Promise<TagPairDetail | null> => getTagValue(pair.name, pair.value),
    ),
  );
  // A resource read while errored throws, so every read checks the error first.
  const pairDetail = () => (detail.error ? undefined : detail.latest);
  // The detail on screen belongs to this URL's pair (the router keeps the page
  // mounted when only the pair changes).
  const exists = () => {
    const current = pairDetail();
    const pair = tagPair();
    return !!current && !!pair && current.name === pair.name && current.value === pair.value;
  };

  // The analytics load once the pair exists, and refresh with the range.
  const scope = () =>
    exists() ? { range: effectiveRange(), pair: tagPair()!, _ping: analyticsPing() } : false;
  // Tagged with its range and pair: while a new range loads, the chart card
  // shows its skeleton, not the previous range's numbers.
  const scopeKey = (range: string, pair: { name: string; value: string } | null) =>
    `${range}|${pair?.name}=${pair?.value}`;
  const [overview] = createResource(
    ...guard.args(scope, async (p) => ({
      key: scopeKey(p.range, p.pair),
      summary: (await getOverview(p.range, undefined, true, tagFilters())) as OverviewSummary,
    })),
  );
  const [usage] = createResource(
    ...guard.args(scope, async (p) => ({
      key: scopeKey(p.range, p.pair),
      series: (await getOverviewAgentUsage(p.range, tagFilters(), 'key')) as UsageSeries,
    })),
  );
  // Every key's platform, so key names carry the same icon as on the Overview.
  const keyPlatformLookup = createKeyPlatformLookup();

  const [recent] = createResource(
    ...guard.args(
      () =>
        exists() ? { range: effectiveRange(), pair: tagPair()!, _ping: messagePing() } : false,
      async (p) =>
        ((await getRecentRequests(p.range, tagFilters())) as { items: MessageRow[] }).items,
    ),
  );

  const overviewData = () => {
    const loaded = overview.error ? undefined : overview.latest;
    return loaded?.key === scopeKey(effectiveRange(), tagPair()) ? loaded.summary : undefined;
  };
  const usageData = () => {
    const loaded = usage.error ? undefined : usage.latest;
    return loaded?.key === scopeKey(effectiveRange(), tagPair()) ? loaded.series : undefined;
  };
  const recentData = () => (recent.error ? undefined : recent.latest);

  const [chartTab, setChartTab] = createSignal<ChartTab>('requests');
  const colorMap = createMemo(() => {
    const names = new Set<string>();
    const series = usageData();
    for (const part of [series?.messageUsage, series?.tokenUsage, series?.costUsage]) {
      for (const name of part?.agents ?? []) names.add(name);
    }
    const map: Record<string, string> = {};
    [...names].sort().forEach((name, index) => {
      map[name] = AGENT_COLORS[index % AGENT_COLORS.length]!;
    });
    return map;
  });

  const subtitle = () => {
    if (!exists()) return 'Tag';
    const keyCount = pairDetail()!.key_count;
    if (keyCount === 0) return 'Tag on no key';
    return `Tag on ${keyCount} ${keyCount === 1 ? 'key' : 'keys'}`;
  };

  const requestsHref = () => {
    const pair = tagPair();
    return pair ? tagRequestsHref(pair.name, pair.value) : '/messages';
  };

  const notFound = () =>
    !urlPair() || (!detail.error && detail.state === 'ready' && detail() === null);

  return (
    <div class="container--lg tag-page">
      <Title>{title()} - Manifest</Title>
      <Meta name="description" content={`Spend, requests and keys of the tag ${title()}.`} />
      <div class="page-header" style="border-bottom: none; padding-bottom: 0;">
        <div>
          <h1 class="page-header__title" data-testid="tag-page-title">
            {title()}
          </h1>
          <p class="page-header__subtitle">{subtitle()}</p>
        </div>
        <Show when={exists()}>
          <div class="header-controls">
            <Select value={range()} onChange={setRange} options={rangeOptions()} />
          </div>
        </Show>
      </div>

      <Show when={!guard.problem()} fallback={<InvalidTag problem={guard.problem()!} />}>
        <Show when={!notFound()} fallback={<TagNotFound title={title()} />}>
          <Show
            when={!detail.error}
            fallback={<ErrorState message={errorMessage(detail.error)} onRetry={refetchDetail} />}
          >
            <Show
              when={exists()}
              fallback={<div class="skeleton skeleton--text tag-page__loading" />}
            >
              <Show
                when={!overview.error}
                fallback={<ErrorState message={errorMessage(overview.error)} />}
              >
                {/* No chart card before the numbers arrive: a "0" would read as an answer. */}
                <Show
                  when={overviewData()}
                  fallback={
                    <div
                      class="skeleton tag-page__chart-skeleton"
                      data-testid="tag-chart-skeleton"
                    />
                  }
                >
                  {(data) => (
                    <UnifiedChartCard
                      activeTab={chartTab()}
                      onTabChange={setChartTab}
                      requestsValue={data().summary.messages.value}
                      requestsTrendPct={data().summary.messages.trend_pct}
                      costValue={data().summary.cost_today.value}
                      costTrendPct={data().summary.cost_today.trend_pct}
                      costInfoTooltip="Actual API key costs only. Subscription usage is not included."
                      tokensValue={data().summary.tokens_today.value}
                      tokensTrendPct={data().summary.tokens_today.trend_pct}
                      range={effectiveRange()}
                      agentRequestTimeseries={usageData()?.messageUsage}
                      agentCostTimeseries={usageData()?.costUsage}
                      agentTimeseries={usageData()?.tokenUsage}
                      colorMap={colorMap()}
                      seriesFilters={
                        <button
                          type="button"
                          class="chart-card__filter-btn chart-card__filter-btn--active"
                          aria-pressed="true"
                        >
                          By key
                        </button>
                      }
                    />
                  )}
                </Show>
              </Show>

              <div class="panel scroll-panel" style="margin-bottom: 24px;">
                <div
                  class="panel__title"
                  style="display: flex; justify-content: space-between; align-items: center;"
                >
                  Recent Requests
                  <A href={requestsHref()} class="view-more-link">
                    View more
                  </A>
                </div>
                <div class="scroll-panel__body" onScroll={toggleScrollFade}>
                  <Show
                    when={recentData()}
                    fallback={<div class="skeleton skeleton--text" style="width: 60%;" />}
                  >
                    {(items) => (
                      <MessageTable
                        items={items()}
                        columns={RECENT_COLUMNS}
                        customProviderName={() => undefined}
                        agentPlatformLookup={keyPlatformLookup}
                        expandable
                        onRowSelect={(id) =>
                          navigate(`${requestsHref()}&request=${encodeURIComponent(id)}`)
                        }
                      />
                    )}
                  </Show>
                </div>
              </div>

              <TagPageKeys
                title={title()}
                keys={pairDetail()?.keys ?? []}
                platformLookup={keyPlatformLookup}
              />
              <TagLimitsSection tagName={tagPair()!.name} tagValue={tagPair()!.value} />
            </Show>
          </Show>
        </Show>
      </Show>
    </div>
  );
};

export default TagPage;

export { TAG_PAGE_RANGE_STORAGE_KEY };
