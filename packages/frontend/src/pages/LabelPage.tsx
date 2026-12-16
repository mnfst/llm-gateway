import { Meta, Title } from '@solidjs/meta';
import { A, useNavigate, useParams } from '@solidjs/router';
import { createMemo, createResource, createSignal, For, Show, type Component } from 'solid-js';
import { formatLabel, validateLabelFilters, type Labels } from 'manifest-shared';
import UnifiedChartCard, { type ChartTab } from '../components/UnifiedChartCard.jsx';
import { AGENT_COLORS } from '../components/MultiAgentTokenChart.jsx';
import ErrorState from '../components/ErrorState.jsx';
import MessageTable from '../components/MessageTable.jsx';
import Select from '../components/Select.jsx';
import { LabelChips } from '../components/LabelChip.jsx';
import LabelLimitsSection from '../components/LabelLimitsSection.jsx';
import {
  COMPACT_COLUMNS,
  type MessageColumnKey,
  type MessageRow,
} from '../components/message-table-types.js';
import { getOverview, getOverviewAgentUsage } from '../services/api/analytics.js';
import { getRecentRequests } from '../services/api/messages.js';
import { getLabelValue, type LabelPairDetail } from '../services/api/labels.js';
import { ApiError } from '../services/api/core.js';
import { createLabelFilterGuard } from '../services/label-filter-guard.js';
import { labelRequestsHref, readLabelPagePair } from '../services/label-filters.js';
import { toggleScrollFade } from '../services/scroll-fade.js';
import { preloadModelDisplayNames } from '../services/model-display.js';
import { usePlanRangeLock } from '../services/plan-range-lock.js';
import { agentPing, analyticsPing, messagePing } from '../services/sse.js';
import '../styles/overview.css';
import '../styles/charts.css';
import '../styles/analytics-overview.css';
import '../styles/labels.css';

/** The Overview's range key: the label page opens in the range the user last chose there. */
export const LABEL_PAGE_RANGE_STORAGE_KEY = 'manifest_global_range';
const RANGE_OPTIONS = [
  { label: 'Last 24 hours', value: '24h' },
  { label: 'Last 7 days', value: '7d' },
  { label: 'Last 30 days', value: '30d' },
  { label: 'Last 90 days', value: '90d' },
  { label: 'Last 365 days', value: '365d' },
];
const VALID_RANGES = new Set(RANGE_OPTIONS.map((option) => option.value));
const PRO_RANGES = new Set(['30d', '90d', '365d']);

function loadRange(): string {
  try {
    const stored = localStorage.getItem(LABEL_PAGE_RANGE_STORAGE_KEY);
    if (stored && VALID_RANGES.has(stored)) return stored;
  } catch {
    /* storage blocked: use the default */
  }
  return '7d';
}

/** The API's sentence for a failed call, or the error's own text. */
function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.detail;
  return err instanceof Error ? err.message : String(err);
}

interface OverviewSummary {
  summary: {
    tokens_today: { value: number; trend_pct: number };
    cost_today: { value: number; trend_pct: number };
    messages: { value: number; trend_pct: number };
  };
}

type Series = { agents: string[]; timeseries: Array<Record<string, number | string>> };
type UsageSeries = { tokenUsage: Series; messageUsage: Series; costUsage: Series };

/** Recent requests show which key sent each one, like the Overview panel. */
const RECENT_COLUMNS: MessageColumnKey[] = (() => {
  const at = COMPACT_COLUMNS.indexOf('model');
  return [...COMPACT_COLUMNS.slice(0, at), 'agent', ...COMPACT_COLUMNS.slice(at)];
})();

/**
 * The page of one label value, /labels/<name>/<value>: its spend, requests and
 * tokens over the range, a chart of the keys that spend under it, its recent
 * requests, and the keys that carry it. Every number comes from the same
 * endpoints as the Overview, filtered on `label.<name>=<value>`.
 */
const LabelPage: Component = () => {
  const params = useParams<{ labelName: string; labelValue: string }>();
  const navigate = useNavigate();
  preloadModelDisplayNames();

  // The pair as the URL spells it, then checked with the shared validator before
  // any call (LEAD-D16): an invalid pair makes no request and says why.
  const urlPair = createMemo(() => readLabelPagePair(params.labelName, params.labelValue));
  const pairProblem = createMemo(() => {
    const pair = urlPair();
    return pair ? validateLabelFilters({ [pair.name]: pair.value }, 1) : null;
  });
  const labelPair = createMemo(() => (pairProblem() ? null : urlPair()));
  const labelFilters = createMemo<Labels>(() => {
    const pair = labelPair();
    return pair ? { [pair.name]: pair.value } : {};
  });
  const title = () => {
    const pair = urlPair();
    return pair ? formatLabel(pair.name, pair.value) : 'Label';
  };

  const [range, setRangeRaw] = createSignal(loadRange());
  const { isProRangeLocked, effectiveRange } = usePlanRangeLock(range, PRO_RANGES, '7d');
  const setRange = (next: string) => {
    if (isProRangeLocked(next)) return;
    setRangeRaw(next);
    try {
      localStorage.setItem(LABEL_PAGE_RANGE_STORAGE_KEY, next);
    } catch {
      /* storage blocked: keep the choice for this page only */
    }
  };
  const rangeOptions = () =>
    RANGE_OPTIONS.map((option) =>
      isProRangeLocked(option.value)
        ? {
            ...option,
            disabled: true,
            badge: (
              <span class="pro-range-badge" aria-label="Pro plan required">
                PRO
              </span>
            ),
          }
        : option,
    );

  // S4's label filter guard (LEAD-D15): no call goes out while the pair is
  // invalid, and a 400 answer shows its sentence in place of the data.
  const guard = createLabelFilterGuard(pairProblem, () => `${title()}|${effectiveRange()}`);

  // The pair itself: its keys, and whether anything uses it (404 → null).
  const [detail, { refetch: refetchDetail }] = createResource(
    ...guard.args(
      () => {
        const pair = labelPair();
        return pair ? { ...pair, _agentPing: agentPing(), _messagePing: messagePing() } : false;
      },
      (pair): Promise<LabelPairDetail | null> => getLabelValue(pair.name, pair.value),
    ),
  );
  // A resource read while errored throws, so every read checks the error first.
  const pairDetail = () => (detail.error ? undefined : detail.latest);
  // The detail on screen belongs to this URL's pair (the router keeps the page
  // mounted when only the pair changes).
  const exists = () => {
    const current = pairDetail();
    const pair = labelPair();
    return !!current && !!pair && current.name === pair.name && current.value === pair.value;
  };

  // The analytics load once the pair exists, and refresh with the range.
  const scope = () =>
    exists() ? { range: effectiveRange(), pair: labelPair()!, _ping: analyticsPing() } : false;
  const [overview] = createResource(
    ...guard.args(
      scope,
      (p) => getOverview(p.range, undefined, true, labelFilters()) as Promise<OverviewSummary>,
    ),
  );
  const [usage] = createResource(
    ...guard.args(
      scope,
      (p) => getOverviewAgentUsage(p.range, labelFilters(), 'key') as Promise<UsageSeries>,
    ),
  );
  const [recent] = createResource(
    ...guard.args(
      () =>
        exists() ? { range: effectiveRange(), pair: labelPair()!, _ping: messagePing() } : false,
      async (p) =>
        ((await getRecentRequests(p.range, labelFilters())) as { items: MessageRow[] }).items,
    ),
  );

  const overviewData = () => (overview.error ? undefined : overview.latest);
  const usageData = () => (usage.error ? undefined : usage.latest);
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
    if (!exists()) return 'Label';
    const keyCount = pairDetail()!.key_count;
    // LEAD-D23: a header source is claimed only when no key ever carried the pair.
    if (keyCount === 0)
      return headerOnly() ? 'Label sent in request headers' : 'Label found on requests';
    return `Label on ${keyCount} ${keyCount === 1 ? 'key' : 'keys'}`;
  };
  const headerOnly = () => pairDetail()?.header_only === true;

  const requestsHref = () => {
    const pair = labelPair();
    return pair ? labelRequestsHref(pair.name, pair.value) : '/messages';
  };

  const notFound = () =>
    !urlPair() || (!detail.error && detail.state === 'ready' && detail() === null);

  return (
    <div class="container--lg label-page">
      <Title>{title()} - Manifest</Title>
      <Meta name="description" content={`Spend, requests and keys of the label ${title()}.`} />
      <div class="page-header" style="border-bottom: none; padding-bottom: 0;">
        <div>
          <h1 class="page-header__title" data-testid="label-page-title">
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

      <Show when={!guard.problem()} fallback={<InvalidLabel problem={guard.problem()!} />}>
        <Show when={!notFound()} fallback={<LabelNotFound title={title()} />}>
          <Show
            when={!detail.error}
            fallback={<ErrorState message={errorMessage(detail.error)} onRetry={refetchDetail} />}
          >
            <Show
              when={exists()}
              fallback={<div class="skeleton skeleton--text label-page__loading" />}
            >
              <Show
                when={!overview.error}
                fallback={<ErrorState message={errorMessage(overview.error)} />}
              >
                <UnifiedChartCard
                  activeTab={chartTab()}
                  onTabChange={setChartTab}
                  requestsValue={overviewData()?.summary.messages.value ?? 0}
                  requestsTrendPct={overviewData()?.summary.messages.trend_pct ?? 0}
                  costValue={overviewData()?.summary.cost_today.value ?? 0}
                  costTrendPct={overviewData()?.summary.cost_today.trend_pct ?? 0}
                  costInfoTooltip="Actual API key costs only. Subscription usage is not included."
                  tokensValue={overviewData()?.summary.tokens_today.value ?? 0}
                  tokensTrendPct={overviewData()?.summary.tokens_today.trend_pct ?? 0}
                  range={effectiveRange()}
                  agentRequestTimeseries={usageData()?.messageUsage}
                  agentCostTimeseries={usageData()?.costUsage}
                  agentTimeseries={usageData()?.tokenUsage}
                  colorMap={colorMap()}
                  seriesFilters={
                    <span class="chart-card__filter-btn chart-card__filter-btn--active">
                      By key
                    </span>
                  }
                />
              </Show>

              <div class="panel scroll-panel" style="margin-bottom: 24px;">
                <div
                  class="panel__title"
                  style="display: flex; justify-content: space-between; align-items: center;"
                >
                  Recent requests
                  <A href={requestsHref()} class="view-more-link">
                    View all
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
                        expandable
                        onRowSelect={(id) =>
                          navigate(`${requestsHref()}&request=${encodeURIComponent(id)}`)
                        }
                      />
                    )}
                  </Show>
                </div>
              </div>

              <div class="panel" style="margin-bottom: 24px;">
                <div class="panel__title">Keys with this label</div>
                <Show
                  when={(pairDetail()?.keys.length ?? 0) > 0}
                  fallback={
                    <p class="label-page__empty" data-testid="label-page-no-keys">
                      <Show when={headerOnly()} fallback={<>No key carries {title()} now.</>}>
                        No key carries {title()}. Its requests set it in the x-manifest-labels
                        header.
                      </Show>
                    </p>
                  }
                >
                  <table class="data-table" data-testid="label-page-keys">
                    <thead>
                      <tr>
                        <th>Key</th>
                        <th>Labels</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={pairDetail()?.keys}>
                        {(key) => (
                          <tr>
                            <td>
                              <A
                                href={`/keys/${encodeURIComponent(key.agent_name)}`}
                                class="label-page__key-link"
                              >
                                {key.display_name || key.agent_name}
                              </A>
                            </td>
                            <td class="workspace-table__labels">
                              <LabelChips labels={key.labels} />
                            </td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </Show>
              </div>
              <LabelLimitsSection labelName={labelPair()!.name} labelValue={labelPair()!.value} />
            </Show>
          </Show>
        </Show>
      </Show>
    </div>
  );
};

/**
 * An invalid pair: the shared validator's sentence and no API call, or the
 * sentence of a 400 answer.
 */
const InvalidLabel: Component<{ problem: string }> = (props) => (
  <div class="empty-state label-filter-problem" role="alert" data-testid="label-page-invalid">
    <div class="empty-state__title">Invalid label</div>
    <p class="label-filter-problem__message">{props.problem}</p>
    <A href="/overview" class="btn btn--outline btn--sm">
      Back to Overview
    </A>
  </div>
);

/** The 404 state: nothing uses the pair yet. */
const LabelNotFound: Component<{ title: string }> = (props) => (
  <div class="empty-state" data-testid="label-page-not-found">
    <div class="empty-state__title">Label not found</div>
    <p>No request or key uses {props.title} yet.</p>
    <A href="/keys" class="btn btn--outline btn--sm" style="margin-top: var(--gap-md);">
      Go to keys
    </A>
  </div>
);

export default LabelPage;
