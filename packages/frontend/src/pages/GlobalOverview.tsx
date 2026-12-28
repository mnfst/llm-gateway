import { Title } from '@solidjs/meta';
import { toggleScrollFade } from '../services/scroll-fade.js';
import { createSafeResource } from '../services/safe-resource.js';
import { A, useNavigate, useSearchParams } from '@solidjs/router';
import {
  createResource,
  createSignal,
  createMemo,
  createEffect,
  on,
  For,
  Show,
  type Component,
} from 'solid-js';
import ErrorState from '../components/ErrorState.jsx';
import AddAgentModal from '../components/AddAgentModal.jsx';
import UpgradeSuccessModal from '../components/UpgradeSuccessModal.jsx';
import { markPlanChosen } from '../services/plan-selection.js';
import { authClient } from '../services/auth-client.js';
import {
  ensureDefaultKey,
  getAgents,
  getGlobalProviders,
  getGlobalProviderUsage,
  getRecentRequests,
  mergeUsage,
} from '../services/api.js';
import { customProviderColor } from '../services/formatters.js';
import { customProviderLogo } from '../components/ProviderIcon.jsx';
import { stripCustomPrefix } from '../services/routing-utils.js';
import {
  getOverview,
  getModelUsage,
  getOverviewAgentUsage,
  getOverviewProviderUsage,
} from '../services/api/analytics.js';
import { usePlanRangeLock } from '../services/plan-range-lock.js';
import { costLabel, formatNumber } from '../services/formatters.js';
import { providerIcon } from '../components/ProviderIcon.jsx';
import { preloadModelDisplayNames } from '../services/model-display.js';
import { PROVIDERS } from '../services/providers.js';
import { AGENT_COLORS } from '../components/MultiAgentTokenChart.jsx';
import InfoTooltip from '../components/InfoTooltip.jsx';
import UnifiedChartCard from '../components/UnifiedChartCard.jsx';
import AutofixKpiCards from '../components/AutofixKpiCards.jsx';
import Sparkline from '../components/Sparkline.jsx';
import FilterSelect from '../components/FilterSelect.jsx';
import Select from '../components/Select.jsx';
import { authLabel, authBadgeFor } from '../components/AuthBadge.jsx';
import {
  RemovedConnectionRow,
  RemovedConnectionsToggle,
} from '../components/RemovedConnections.jsx';
import { connectionReliability, removedConnections } from '../services/connection-reliability.js';
import { PLATFORM_GROUP_BY, type TagFilters, type Tags } from 'manifest-shared';
import { keyIcon } from '../services/key-icon.js';
import TagFilter, { tagFilterOptionsFrom } from '../components/TagFilter.jsx';
import { platformsOfKeys } from '../services/tag-filter-model.js';
import { TagChips } from '../components/TagChip.jsx';
import TagGroupSelect from '../components/TagGroupSelect.jsx';
import { getTags } from '../services/api/tags.js';
import {
  neutralSeriesColors,
  tagFilterSearchPatch,
  tagFiltersKey,
  tagFilterQuery,
  isTagSeriesKey,
  platformSeriesDisplayName,
  tagSeriesDisplayName,
  clearTagFiltersPatch,
  readTagFilterState,
} from '../services/tag-filters.js';
import { createTagFilterGuard } from '../services/tag-filter-guard.js';
import TagFilterProblem from '../components/TagFilterProblem.jsx';
import { PageOptionsMenu, LayoutBar, PageGrid } from '../components/PageLayoutControls.jsx';
import { createPageLayout } from '../services/page-layout.js';
import GlobalOverviewSkeleton from '../components/GlobalOverviewSkeleton.jsx';
import MessageTable from '../components/MessageTable.jsx';
import {
  COMPACT_COLUMNS,
  type MessageColumnKey,
  type MessageRow,
} from '../components/message-table-types.js';
import {
  agentPing,
  analyticsPing,
  messagePing,
  refreshAgents,
  routingPing,
} from '../services/sse.js';
import '../styles/overview.css';
import '../styles/charts.css';
import '../styles/analytics-overview.css';
import '../styles/routing.css';
import {
  getAutofixStats,
  getAutofixTimeseries,
  getPerProviderReliability,
  getPerAgentReliability,
  getPerModelReliability,
  selfHealedCount,
  successRate,
  attemptSuccessRate,
  totalAttemptsTooltip,
  MODEL_SUCCESS_RATE_TOOLTIP,
  CONNECTION_SUCCESS_RATE_TOOLTIP,
  HARNESS_SUCCESS_RATE_TOOLTIP,
  HARNESS_TOTAL_REQUESTS_TOOLTIP,
} from '../services/api/analytics.js';

interface ProviderGroup {
  provider: string;
  auth_type: string;
  /** Backend-resolved name for `custom:<uuid>` groups; null for built-ins. */
  display_name?: string | null;
  connection_count: number;
  connections: Array<{ id: string; label: string; is_active: boolean }>;
  total_models: number;
  consumption_tokens: number;
  consumption_messages: number;
  consumption_cost: number;
  last_used_at: string | null;
  sparkline_7d: number[];
}

interface CostByModelRow {
  model: string;
  display_name: string;
  tokens: number;
  share_pct: number;
  estimated_cost: number | null;
  auth_type: string | null;
  provider: string | null;
  custom_provider_name?: string | null;
}

interface OverviewResponse {
  summary: {
    tokens_today: { value: number; trend_pct: number };
    cost_today: { value: number; trend_pct: number };
    messages: { value: number; trend_pct: number };
  };
  request_reliability: {
    total: number;
    successful: number;
    success_rate: number;
    attempt_success_rate: number;
    manifest_lift_pct: number;
    recovered: number;
  } | null;
  token_usage: Array<{ hour?: string; date?: string; input_tokens: number; output_tokens: number }>;
  message_usage: Array<{ hour?: string; date?: string; count: number }>;
  has_data: boolean;
  has_providers: boolean;
}

interface AgentRow {
  agent_name: string;
  display_name: string;
  agent_category: string | null;
  agent_platform: string | null;
  tags?: Tags;
  message_count: number;
  total_tokens: number;
  sparkline: number[];
}

const RANGE_OPTIONS = [
  { label: 'Last 24 hours', value: '24h' },
  { label: 'Last 7 days', value: '7d' },
  { label: 'Last 30 days', value: '30d' },
  { label: 'Last 90 days', value: '90d' },
  { label: 'Last 365 days', value: '365d' },
];
const PRO_DASHBOARD_RANGES = new Set(['30d', '90d', '365d']);

const RANGE_STORAGE_KEY = 'manifest_global_range';
const GROUP_STORAGE_KEY = 'manifest_global_group';
/** A tag grouping is stored as `tag:<name>`. */
const TAG_GROUP_PREFIX = 'tag:';
/** The "By platform" grouping; its API `group_by` has the same name. */
const PLATFORM_GROUP = PLATFORM_GROUP_BY;

function loadRange(): string {
  try {
    const v = localStorage.getItem(RANGE_STORAGE_KEY);
    if (v === '24h' || v === '7d' || v === '30d' || v === '90d' || v === '365d') return v;
  } catch {
    /* ignore */
  }
  return '7d';
}

/** Placeholder rows for a panel whose own data is still loading. */
const PanelRowsSkeleton = () => (
  <div data-testid="panel-rows-skeleton">
    <For each={[1, 2, 3]}>
      {() => (
        <div style="display: flex; align-items: center; gap: 12px; padding: 8px 0;">
          <div class="skeleton skeleton--text" style="width: 140px;" />
          <div class="skeleton skeleton--text" style="width: 100px;" />
          <div class="skeleton skeleton--text" style="width: 50px;" />
        </div>
      )}
    </For>
  </div>
);

const GlobalOverview: Component = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const session = authClient.useSession();
  const isUpgraded = searchParams.upgraded === '1';
  if (isUpgraded) {
    const uid = session()?.data?.user?.id;
    if (uid) markPlanChosen(uid);
  }
  const [upgradeModalOpen, setUpgradeModalOpen] = createSignal(isUpgraded);

  const closeUpgradeModal = () => {
    setUpgradeModalOpen(false);
    window.history.replaceState(null, '', '/overview');
  };

  preloadModelDisplayNames();

  // ── Range state (persisted in localStorage) ──────────────────────────
  const [chartRange, setChartRangeRaw] = createSignal(loadRange());
  const {
    isFreePlan,
    isProRangeLocked,
    effectiveRange: effectiveChartRange,
  } = usePlanRangeLock(chartRange, PRO_DASHBOARD_RANGES, '7d');
  const setChartRange = (v: string) => {
    if (isFreePlan() && PRO_DASHBOARD_RANGES.has(v)) return;
    setChartRangeRaw(v);
    try {
      localStorage.setItem(RANGE_STORAGE_KEY, v);
    } catch {
      /* ignore */
    }
  };

  // ── Group by state (persisted in localStorage) ───────────────────────
  const loadGroup = (): string => {
    try {
      const v = localStorage.getItem(GROUP_STORAGE_KEY);
      if (v === 'status' || v === 'provider' || v === 'agent' || v === PLATFORM_GROUP) return v;
      if (v?.startsWith(TAG_GROUP_PREFIX) && v.length > TAG_GROUP_PREFIX.length) return v;
    } catch {
      /* ignore */
    }
    return 'status';
  };
  const [groupBy, setGroupByRaw] = createSignal(loadGroup());
  const setGroupBy = (v: string) => {
    setGroupByRaw(v);
    try {
      localStorage.setItem(GROUP_STORAGE_KEY, v);
    } catch {
      /* ignore */
    }
  };

  // ── Tags: the filter in the URL, the names for the group-by ────────
  // An invalid URL filter makes no call and shows the validator's sentence (LEAD-D15).
  const tagFilterState = createMemo(() => readTagFilterState({ ...searchParams }));
  const tagFilters = (): TagFilters => tagFilterState().tagFilters;
  const filtersKey = () => tagFiltersKey(tagFilters());
  const clearTagFilters = () => setSearchParams(clearTagFiltersPatch({ ...searchParams }));
  const guard = createTagFilterGuard(
    () => tagFilterState().error,
    () => `${effectiveChartRange()}|${filtersKey()}`,
  );
  const setTagFilters = (next: TagFilters) =>
    setSearchParams(tagFilterSearchPatch(tagFilters(), next));
  const [tagSummaries] = createResource(
    () => ({ _agentPing: agentPing(), _analyticsPing: analyticsPing() }),
    async () => {
      try {
        const summaries = await getTags();
        return Array.isArray(summaries) ? summaries : null;
      } catch {
        return null;
      }
    },
  );
  const tagNames = () => (tagSummaries() ?? []).map((summary) => summary.name);
  // A stored tag grouping whose name the account no longer uses (or a tag
  // list that failed to load) falls back to "By key".
  const effectiveGroup = () => {
    const group = groupBy();
    if (!group.startsWith(TAG_GROUP_PREFIX)) return group;
    const summaries = tagSummaries();
    if (summaries === undefined) return tagSummaries.loading ? group : 'agent';
    if (summaries === null) return 'agent';
    return tagNames().includes(group.slice(TAG_GROUP_PREFIX.length)) ? group : 'agent';
  };
  const groupTagName = () => {
    const group = effectiveGroup();
    return group.startsWith(TAG_GROUP_PREFIX) ? group.slice(TAG_GROUP_PREFIX.length) : null;
  };
  /** True when the series are values (`v:` keys): a tag's or the keys' platforms. */
  const groupsByValue = () => groupTagName() !== null || effectiveGroup() === PLATFORM_GROUP;

  // ── Chart view state ─────────────────────────────────────────────────
  const [chartView, setChartView] = createSignal<'requests' | 'selfheal' | 'tokens' | 'cost'>(
    'requests',
  );

  const proBadge = () => (
    <span class="pro-range-badge" aria-label="Pro plan required">
      PRO
    </span>
  );
  const rangeOptions = () =>
    RANGE_OPTIONS.map((option) =>
      isProRangeLocked(option.value) ? { ...option, disabled: true, badge: proBadge() } : option,
    );
  createEffect(() => {
    if (isFreePlan() && PRO_DASHBOARD_RANGES.has(chartRange())) {
      setChartRange('7d');
    }
  });

  // ── Data resources (5 parallel) ──────────────────────────────────────
  const [overviewResult, { refetch: refetchOverview }] = createSafeResource(
    ...guard.args(
      () => ({
        range: effectiveChartRange(),
        filters: filtersKey(),
        _ping: analyticsPing(),
      }),
      async (p) => ({
        scope: `${p.range}|${p.filters}`,
        data: (await getOverview(p.range, undefined, true, tagFilters())) as OverviewResponse,
      }),
    ),
  );
  const overview = () => overviewResult()?.data;

  // Show the skeleton on a range or tag-filter change, but not on the frequent
  // background SSE `_ping` refetches (those update in place). Track the scope
  // the visible overview belongs to; while a newer scope is loading, the old
  // numbers (another range, or unfiltered) are hidden.
  const [loadedScope, setLoadedScope] = createSignal<string>();
  createEffect(() => {
    const result = overviewResult();
    if (!overviewResult.loading && result !== undefined) setLoadedScope(result.scope);
  });
  // Recent Requests and Model usage load on their own, in parallel with the
  // overview, so neither waits on it. Recent Requests follows the live message
  // feed; Model usage is an aggregate and refreshes at the analytics cadence.
  // Each keeps the range it was loaded for, so a range change shows the
  // panel's skeleton instead of the previous range's rows.
  const panelScope = () => `${effectiveChartRange()}|${filtersKey()}`;
  const [recentRequestsResult, { refetch: refetchRecentRequests }] = createSafeResource(
    ...guard.args(
      () => ({
        range: effectiveChartRange(),
        scope: panelScope(),
        _ping: messagePing(),
      }),
      async (p) => ({
        scope: p.scope,
        data: ((await getRecentRequests(p.range, tagFilters())) as { items: MessageRow[] }).items,
      }),
    ),
  );
  const recentRequests = () => {
    const result = recentRequestsResult();
    return result?.scope === panelScope() ? result.data : undefined;
  };
  const [modelUsageResult, { refetch: refetchModelUsage }] = createSafeResource(
    ...guard.args(
      () => ({
        range: effectiveChartRange(),
        scope: panelScope(),
        _ping: analyticsPing(),
      }),
      async (p) => ({
        scope: p.scope,
        data: (await getModelUsage(p.range, undefined, tagFilters())) as CostByModelRow[],
      }),
    ),
  );
  const modelUsage = () => {
    const result = modelUsageResult();
    return result?.scope === panelScope() ? result.data : undefined;
  };
  const scopeChanging = () => overviewResult.loading && loadedScope() !== panelScope();

  const [agents] = createResource(
    () => ({ _agentPing: agentPing(), _analyticsPing: analyticsPing() }),
    async () => {
      try {
        const data = (await getAgents()) as { agents?: AgentRow[] } | AgentRow[] | null;
        return Array.isArray(data) ? data : (data?.agents ?? []);
      } catch {
        return [] as AgentRow[];
      }
    },
  );

  // CONFIG resource — paints the provider table immediately (cheap endpoint).
  // Provider rows/status are routing-domain state: a connect/disconnect/rename
  // emits a `routing` SSE event (→ routingPing), so the config list must key on
  // routingPing to stay fresh. agentPing is kept because a new/removed agent can
  // also change which providers appear in the global view.
  const [providerConfig] = createResource(
    () => ({ a: agentPing(), r: routingPing() }),
    async () => {
      try {
        // Removed connections that still name requests come too: they keep
        // the dashboard on screen once the last live one is gone.
        return (await getGlobalProviders({ includeRemoved: true })).providers;
      } catch {
        return [];
      }
    },
  );
  // The connections the table lists: the removed ones sit behind their own line.
  const liveConfig = () => {
    const config = providerConfig();
    if (config === undefined) return undefined;
    return config.flatMap((group) => {
      const live = group.connections.filter((connection) => !connection.removed_at);
      if (group.connections.length > 0 && live.length === 0) return [];
      return [{ ...group, connections: live, connection_count: live.length }];
    });
  };
  const hadConnections = () =>
    (providerConfig() ?? []).some((group) => group.connections.some((c) => c.removed_at));

  // USAGE resource — the expensive 30d aggregation, fetched independently. Its
  // source carries the SSE ping signals (new message activity → analyticsPing,
  // a provider connect/disconnect/rename → routingPing) so stats refresh live.
  const [providerUsage] = createResource(
    () => ({ m: analyticsPing(), r: routingPing() }),
    async () => {
      try {
        return (await getGlobalProviderUsage()).providers;
      } catch {
        return [];
      }
    },
  );

  // ── Autofix resources ─────────────────────────────────
  const autofixScope = createMemo(() => ({
    range: effectiveChartRange(),
    filters: filtersKey(),
  }));
  const [autofixStatsResult] = createSafeResource(
    ...guard.args(
      () => ({ scope: autofixScope(), _ping: analyticsPing() }),
      async (p) => ({
        scope: p.scope,
        data: await getAutofixStats(p.scope.range, undefined, tagFilters()),
      }),
    ),
  );
  const autofixStats = () => {
    const result = autofixStatsResult();
    return result?.scope === autofixScope() ? result.data : undefined;
  };

  // Disposition timeseries: feeds the "By request status" chart view AND the
  // Self-healed requests tab (recovered subset: healed + fallback series).
  const [requestStatusTs] = createSafeResource(
    ...guard.args(
      () => ({
        range: effectiveChartRange(),
        filters: filtersKey(),
        _ping: analyticsPing(),
      }),
      (p) => getAutofixTimeseries(p.range, 'disposition', undefined, false, tagFilters()),
    ),
  );
  const selfHealedTs = () => {
    const ts = requestStatusTs();
    if (!ts) return undefined;
    const picked = ts.keys
      .map((k, i) => ({ k, i }))
      .filter(({ k }) => k === 'healed' || k === 'fallback');
    return {
      ...ts,
      keys: picked.map(({ k }) => k),
      buckets: ts.buckets.map((b) => ({
        bucket: b.bucket,
        counts: picked.map(({ i }) => b.counts[i] ?? 0),
      })),
    };
  };

  // Key table usage, driven by the page range selector (the workspace
  // agents endpoint is a fixed window; this table must follow the filter).
  const [harnessUsage] = createSafeResource(
    ...guard.args(
      () => ({
        range: effectiveChartRange(),
        filters: filtersKey(),
        _ping: analyticsPing(),
      }),
      (p) => getOverviewAgentUsage(p.range, tagFilters()) as Promise<UsageTSResult>,
    ),
  );
  const harnessUsageFor = (agentName: string) => {
    const ts = harnessUsage()?.tokenUsage;
    if (!ts || !ts.agents.includes(agentName)) return null;
    const spark: number[] = [];
    let total = 0;
    for (const row of ts.timeseries) {
      const v = Number(row[agentName] ?? 0);
      spark.push(v);
      total += v;
    }
    return { total, spark };
  };

  const [agentReliability] = createSafeResource(
    ...guard.args(
      () => ({
        range: effectiveChartRange(),
        filters: filtersKey(),
        _ping: analyticsPing(),
      }),
      (p) => getPerAgentReliability(p.range, tagFilters()),
    ),
  );

  const [providerReliability] = createSafeResource(
    ...guard.args(
      () => ({
        range: effectiveChartRange(),
        filters: filtersKey(),
        _ping: analyticsPing(),
      }),
      (p) => getPerProviderReliability(p.range, undefined, tagFilters()),
    ),
  );

  const [modelReliability] = createSafeResource(
    ...guard.args(
      () => ({
        range: effectiveChartRange(),
        filters: filtersKey(),
        _ping: analyticsPing(),
      }),
      (p) => getPerModelReliability(p.range, undefined, tagFilters()),
    ),
  );

  // Shimmer the usage cells until the first usage load resolves; SSE refetches
  // keep the prior numbers on screen so the table doesn't flicker.

  // Merged groups (config + usage by provider+auth_type) drive the table.
  // `providers()` stays `undefined` until config resolves so the existing
  // `providers() !== undefined` "has loaded" checks keep working.
  const providers = () => {
    const config = liveConfig();
    if (config === undefined) return undefined;
    return mergeUsage(config, providerUsage()) as unknown as ProviderGroup[];
  };

  type TSResult = { agents: string[]; timeseries: Array<Record<string, number | string>> };
  type UsageTSResult = { tokenUsage: TSResult; messageUsage: TSResult; costUsage: TSResult };
  const usageFetcher = (range: string, group: string): Promise<UsageTSResult> => {
    const filters = tagFilters();
    if (group === 'provider') {
      return getOverviewProviderUsage(range, filters) as Promise<UsageTSResult>;
    }
    if (group.startsWith(TAG_GROUP_PREFIX)) {
      const name = group.slice(TAG_GROUP_PREFIX.length);
      return getOverviewAgentUsage(range, filters, `tag.${name}`) as Promise<UsageTSResult>;
    }
    if (group === PLATFORM_GROUP) {
      return getOverviewAgentUsage(range, filters, PLATFORM_GROUP) as Promise<UsageTSResult>;
    }
    return getOverviewAgentUsage(range, filters) as Promise<UsageTSResult>;
  };

  const [usageTimeseries] = createSafeResource(
    ...guard.args(
      () => ({
        range: effectiveChartRange(),
        group: effectiveGroup(),
        filters: filtersKey(),
        _ping: analyticsPing(),
      }),
      (p) => usageFetcher(p.range, p.group),
    ),
  );

  // Provider-grouped series key custom providers as 'custom:<uuid>'. Remap
  // those keys to the provider's display name so the filter, legend, and
  // tooltip read like every other provider. Reactive to customProviderData,
  // so names fill in once that resource resolves.
  const displaySeriesName = (key: string) => {
    if (effectiveGroup() === PLATFORM_GROUP && isTagSeriesKey(key)) {
      return platformSeriesDisplayName(key);
    }
    if (groupTagName() !== null && isTagSeriesKey(key)) return tagSeriesDisplayName(key);
    const name = key.startsWith('custom:')
      ? (providers()?.find((g) => g.provider === key)?.display_name ?? null)
      : null;
    // 'hour'/'date' are the row's bucket columns — never let a custom
    // provider named like them clobber the axis.
    return name && name !== 'hour' && name !== 'date' ? name : key;
  };
  const remapCustomSeries = (raw: TSResult | undefined): TSResult | undefined => {
    if (!raw || !raw.agents.some((a) => a.startsWith('custom:') || isTagSeriesKey(a))) {
      return raw;
    }
    return {
      agents: raw.agents.map(displaySeriesName),
      timeseries: raw.timeseries.map((row) =>
        Object.fromEntries(Object.entries(row).map(([k, v]) => [displaySeriesName(k), v])),
      ),
    };
  };
  const tokenSeries = createMemo(() => remapCustomSeries(usageTimeseries()?.tokenUsage));
  const messageSeries = createMemo(() => remapCustomSeries(usageTimeseries()?.messageUsage));
  const costSeries = createMemo(() => remapCustomSeries(usageTimeseries()?.costUsage));

  // ── Key filter state (sessionStorage) ────────────────────────────
  // Scope the persisted selection by groupBy(): the provider grouping and the
  // key grouping list completely different series, so a single shared set
  // would carry key names into provider mode (and vice versa), filtering
  // out every series and blanking the chart. A per-grouping key keeps each
  // mode's selection independent.
  const storageKey = () => `global-agent-filter:${effectiveGroup()}`;
  const loadSavedAgents = (key: string): Set<string> => {
    try {
      const saved = sessionStorage.getItem(key);
      if (saved) return new Set(JSON.parse(saved) as string[]);
    } catch {
      /* ignore */
    }
    return new Set();
  };
  const [selectedAgents, setSelectedAgents] = createSignal<Set<string>>(
    loadSavedAgents(storageKey()),
  );
  // When the grouping changes, reload the selection persisted for that grouping
  // (defaulting to "all selected" when none was saved for it).
  createEffect(
    on(
      () => effectiveGroup(),
      () => setSelectedAgents(loadSavedAgents(storageKey())),
      { defer: true },
    ),
  );
  const allAgents = createMemo(() => {
    const tokenAgents = tokenSeries()?.agents ?? [];
    const msgAgents = messageSeries()?.agents ?? [];
    const costAgents = costSeries()?.agents ?? [];
    const set = new Set([...tokenAgents, ...msgAgents, ...costAgents]);
    return [...set].sort();
  });

  const agentColorMap = createMemo(() => {
    const map: Record<string, string> = {};
    const list = allAgents();
    for (let i = 0; i < list.length; i++) {
      map[list[i]!] = AGENT_COLORS[i % AGENT_COLORS.length]!;
    }
    const neutral = neutralSeriesColors(effectiveGroup() === PLATFORM_GROUP);
    for (const name of groupsByValue() ? list : []) {
      if (Object.hasOwn(neutral, name)) map[name] = neutral[name]!;
    }
    return map;
  });

  const effectiveSelected = () => {
    const sel = selectedAgents();
    const all = allAgents();
    if (all.length === 0) return sel;
    // Prune the persisted selection against the series actually present for the
    // current grouping. If nothing intersects (e.g. a stale set left over from
    // the other grouping, or an empty selection), fall back to "all selected"
    // so the chart never renders blank.
    const pruned = new Set(all.filter((a) => sel.has(a)));
    if (pruned.size === 0) return new Set(all);
    return pruned;
  };

  const toggleAgent = (agent: string) => {
    const current = effectiveSelected();
    const next = new Set(current);
    if (next.has(agent)) {
      next.delete(agent);
    } else {
      next.add(agent);
    }
    setSelectedAgents(next);
    try {
      sessionStorage.setItem(storageKey(), JSON.stringify([...next]));
    } catch {
      /* ignore */
    }
  };
  const setAllAgents = (on: boolean) => {
    const next = on ? new Set(allAgents()) : new Set<string>();
    setSelectedAgents(next);
    try {
      sessionStorage.setItem(storageKey(), JSON.stringify([...next]));
    } catch {
      /* ignore */
    }
  };

  const filteredAgentTimeseries = createMemo(() => {
    const raw = tokenSeries();
    if (!raw) return undefined;
    const sel = effectiveSelected();
    if (sel.size === 0) return raw;
    const filtered_agents = raw.agents.filter((a) => sel.has(a));
    const timeseries = raw.timeseries.map((row) => {
      const filtered: Record<string, number | string> = {};
      for (const [k, v] of Object.entries(row)) {
        if (k === 'hour' || k === 'date' || sel.has(k)) filtered[k] = v;
      }
      return filtered;
    });
    return { agents: filtered_agents, timeseries };
  });

  const filteredAgentMessageTimeseries = createMemo(() => {
    const raw = messageSeries();
    if (!raw) return undefined;
    const sel = effectiveSelected();
    if (sel.size === 0) return raw;
    const filtered_agents = raw.agents.filter((a) => sel.has(a));
    const timeseries = raw.timeseries.map((row) => {
      const filtered: Record<string, number | string> = {};
      for (const [k, v] of Object.entries(row)) {
        if (k === 'hour' || k === 'date' || sel.has(k)) filtered[k] = v;
      }
      return filtered;
    });
    return { agents: filtered_agents, timeseries };
  });

  const filteredAgentCostTimeseries = createMemo(() => {
    const raw = costSeries();
    if (!raw) return undefined;
    const sel = effectiveSelected();
    if (sel.size === 0) return raw;
    const filtered_agents = raw.agents.filter((a: string) => sel.has(a));
    const timeseries = raw.timeseries.map((row: Record<string, number | string>) => {
      const filtered: Record<string, number | string> = {};
      for (const [k, v] of Object.entries(row)) {
        if (k === 'hour' || k === 'date' || sel.has(k)) filtered[k] = v;
      }
      return filtered;
    });
    return { agents: filtered_agents, timeseries };
  });

  // ── Derived data ─────────────────────────────────────────────────────
  const agentList = () => (agents() ?? []) as AgentRow[];
  const providerList = () => (providers() ?? []) as ProviderGroup[];
  // Removed connections that served requests in the period: one line stands
  // for them until it is asked to show them.
  const removedList = createMemo(() => removedConnections(providerReliability()));
  const [showRemoved, setShowRemoved] = createSignal(false);

  // The key column of Recent Requests shows the same icon as the Keys table.
  const keyPlatforms = createMemo(
    () =>
      new Map(
        agentList().map((a) => [
          a.agent_name,
          { platform: a.agent_platform ?? null, category: a.agent_category ?? null },
        ]),
      ),
  );
  const keyPlatformLookup = (name: string) => keyPlatforms().get(name);

  const sortedAgents = createMemo(() => {
    return [...agentList()].sort((a, b) => (b.total_tokens ?? 0) - (a.total_tokens ?? 0));
  });

  // Onboarding: detect empty states
  const hasNoAgents = () => agents() !== undefined && agentList().length === 0;
  // An account whose connections were all removed keeps its history on screen.
  const hasNoProviders = () =>
    providers() !== undefined && providerList().length === 0 && !hadConnections();

  // The New key dialog opens on demand only. A first-time account gets its
  // "default" key instead (C10): self-hosted admins land here straight from
  // Setup, without the Welcome flow. ensure-default creates nothing for an
  // account that has, or had, a key, so a deleted default key stays deleted.
  const [addAgentOpen, setAddAgentOpen] = createSignal(false);
  let defaultKeyRequested = false;
  createEffect(
    on(
      () => hasNoAgents(),
      (empty) => {
        if (!empty || defaultKeyRequested) return;
        defaultKeyRequested = true;
        void ensureDefaultKey()
          .then((result) => {
            if (result?.agent) refreshAgents();
          })
          .catch(() => undefined);
      },
    ),
  );

  const layout = createPageLayout('overview');

  return (
    <div class="container--lg">
      <Title>Overview | Manifest</Title>

      {/* Add Key Modal */}
      <AddAgentModal open={addAgentOpen()} onClose={() => setAddAgentOpen(false)} />
      <UpgradeSuccessModal open={upgradeModalOpen()} onClose={closeUpgradeModal} />

      {/* ── 1. Page Header ──────────────────────────────────────────── */}
      <div class="page-header" style="border-bottom: none; padding-bottom: 0;">
        <div>
          <h1 class="page-header__title">Overview</h1>
          <p class="page-header__subtitle">All your keys and providers</p>
        </div>
        <Show when={!hasNoAgents() || !hasNoProviders()}>
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end;">
            <TagFilter
              options={tagFilterOptionsFrom(tagSummaries())}
              platforms={platformsOfKeys(agents())}
              tagFilters={tagFilters()}
              onChange={setTagFilters}
            />
            <Select value={chartRange()} onChange={setChartRange} options={rangeOptions()} />
            {/* Only beside a dashboard: an account still setting up sees no layout option. */}
            <Show when={!hasNoAgents() && !hasNoProviders()}>
              <PageOptionsMenu layout={layout} />
            </Show>
          </div>
        </Show>
      </div>

      {/* Onboarding empty state: replaces all dashboard content */}
      <Show when={hasNoAgents() && hasNoProviders()}>
        <div style="display: flex; flex-direction: column; align-items: center; text-align: center; padding: 48px 24px; gap: 8px; width: 100%; background: hsl(var(--muted) / 0.45); border-radius: var(--radius);">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="32"
            height="32"
            fill="currentColor"
            viewBox="0 0 24 24"
            style="color: hsl(var(--muted-foreground)); margin-bottom: 4px;"
            aria-hidden="true"
          >
            <path d="M4 2H2v19c0 .55.45 1 1 1h19v-2H4z" />
            <path d="M11 18c.55 0 1-.45 1-1V6c0-.55-.45-1-1-1H7c-.55 0-1 .45-1 1v11c0 .55.45 1 1 1zm-1-2H8v-2h2zm0-9v5H8V7zm9 11c.55 0 1-.45 1-1V3c0-.55-.45-1-1-1h-4c-.55 0-1 .45-1 1v14c0 .55.45 1 1 1zm-1-2h-2v-6h2zM16 4h2v4h-2z" />
          </svg>
          <div style="font-size: var(--font-size-base); font-weight: 600; color: hsl(var(--foreground));">
            No activity yet
          </div>
          <div style="font-size: var(--font-size-sm); color: hsl(var(--muted-foreground)); margin-bottom: 8px;">
            Set up your key and connect at least one provider. Once your key sends requests, data
            will appear here.
          </div>
          <button class="btn btn--primary btn--sm" onClick={() => setAddAgentOpen(true)}>
            Connect a platform
          </button>
        </div>
      </Show>

      {/* A provider and no key: the default key was deleted, and C10 never
          recreates it (LEAD-D21). */}
      <Show when={hasNoAgents() && !hasNoProviders()}>
        <div
          data-testid="no-key-empty-state"
          style="display: flex; flex-direction: column; align-items: center; text-align: center; padding: 48px 24px; gap: 8px; width: 100%; background: hsl(var(--muted) / 0.45); border-radius: var(--radius);"
        >
          <div style="font-size: var(--font-size-base); font-weight: 600; color: hsl(var(--foreground));">
            You have no key yet.
          </div>
          <div style="font-size: var(--font-size-sm); color: hsl(var(--muted-foreground)); margin-bottom: 8px;">
            Create a key, then point your platform at Manifest with its secret.
          </div>
          <button class="btn btn--primary btn--sm" onClick={() => setAddAgentOpen(true)}>
            New key
          </button>
        </div>
      </Show>

      <Show when={!hasNoAgents() && hasNoProviders()}>
        <div style="display: flex; flex-direction: column; align-items: center; text-align: center; padding: 48px 24px; gap: 8px; width: 100%; background: hsl(var(--muted) / 0.45); border-radius: var(--radius);">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="32"
            height="32"
            fill="currentColor"
            viewBox="0 0 24 24"
            style="color: hsl(var(--muted-foreground)); margin-bottom: 4px;"
            aria-hidden="true"
          >
            <path d="M4 2H2v19c0 .55.45 1 1 1h19v-2H4z" />
            <path d="M11 18c.55 0 1-.45 1-1V6c0-.55-.45-1-1-1H7c-.55 0-1 .45-1 1v11c0 .55.45 1 1 1zm-1-2H8v-2h2zm0-9v5H8V7zm9 11c.55 0 1-.45 1-1V3c0-.55-.45-1-1-1h-4c-.55 0-1 .45-1 1v14c0 .55.45 1 1 1zm-1-2h-2v-6h2zM16 4h2v4h-2z" />
          </svg>
          <div style="font-size: var(--font-size-base); font-weight: 600; color: hsl(var(--foreground));">
            No providers connected
          </div>
          {/* A first-time account has its one default key: name it, so the
              user sees where its secret and the Connect a platform block are. */}
          <Show when={agentList().length === 1 ? agentList()[0] : undefined}>
            {(onlyKey) => (
              <div
                style="font-size: var(--font-size-sm); color: hsl(var(--muted-foreground));"
                data-testid="only-key"
              >
                Your key{' '}
                {/* Same treatment as the dashboard's other inline links (Terms, Privacy Policy) */}
                <A
                  href={`/keys/${encodeURIComponent(onlyKey().agent_name)}`}
                  style="color: hsl(var(--foreground)); font-weight: 600; text-decoration: underline;"
                >
                  {onlyKey().display_name || onlyKey().agent_name}
                </A>{' '}
                is ready.
              </div>
            )}
          </Show>
          <div style="font-size: var(--font-size-sm); color: hsl(var(--muted-foreground)); margin-bottom: 8px;">
            Connect a model provider to start routing your keys' LLM calls.
          </div>
          <A
            href="/models?panel=add"
            class="btn btn--primary btn--sm"
            style="text-decoration: none;"
          >
            Connect provider
          </A>
        </div>
      </Show>

      <Show when={!hasNoAgents() && !hasNoProviders() && guard.problem() !== null}>
        <TagFilterProblem message={guard.problem()!} onClear={clearTagFilters} />
      </Show>

      {/* Dashboard content: hidden when fully empty */}
      <Show
        when={
          guard.problem() === null &&
          !hasNoAgents() &&
          !hasNoProviders() &&
          !scopeChanging() &&
          overview() !== undefined &&
          agents() !== undefined &&
          providers() !== undefined
        }
        fallback={
          <Show when={!hasNoAgents() && !hasNoProviders() && guard.problem() === null}>
            <Show when={overviewResult.error} fallback={<GlobalOverviewSkeleton />}>
              <ErrorState error={overviewResult.error} onRetry={refetchOverview} />
            </Show>
          </Show>
        }
      >
        <LayoutBar layout={layout} />
        <PageGrid
          layout={layout}
          blocks={{
            /* ── Autofix KPI cards ── */
            stats: () => (
              <>
                <AutofixKpiCards
                  stats={autofixStats()}
                  range={effectiveChartRange()}
                  filterQuery={tagFilterQuery(tagFilters())}
                />
              </>
            ),
            /* ── 2. Unified Chart Card ─────────────────────────────────── */
            chart: () => (
              <>
                {(() => {
                  const o = () => overview()!;
                  // A request can touch several providers, so the Requests tab only
                  // groups by status or key; usage tabs (tokens/cost) only group
                  // by provider or key. One stored groupBy, coerced per tab.
                  const requestsGroup = () => {
                    const group = effectiveGroup();
                    return group === 'agent' ||
                      group === PLATFORM_GROUP ||
                      group.startsWith(TAG_GROUP_PREFIX)
                      ? group
                      : 'status';
                  };
                  const usageGroup = () => {
                    const group = effectiveGroup();
                    return group === 'provider' ||
                      group === PLATFORM_GROUP ||
                      group.startsWith(TAG_GROUP_PREFIX)
                      ? group
                      : 'agent';
                  };
                  const tagGroupButtons = () => (
                    <>
                      <button
                        class="chart-card__filter-btn"
                        classList={{
                          'chart-card__filter-btn--active': effectiveGroup() === PLATFORM_GROUP,
                        }}
                        onClick={() => setGroupBy(PLATFORM_GROUP)}
                      >
                        By platform
                      </button>
                      <TagGroupSelect
                        names={tagNames()}
                        active={groupTagName()}
                        onSelect={(name) => setGroupBy(`${TAG_GROUP_PREFIX}${name}`)}
                      />
                    </>
                  );
                  return (
                    <UnifiedChartCard
                      activeTab={chartView()}
                      onTabChange={setChartView}
                      requestsValue={o().summary.messages.value}
                      requestsTrendPct={o().summary.messages.trend_pct}
                      selfHealedValue={
                        (autofixStats()?.autofix_saves.value ?? 0) +
                        (autofixStats()?.fallback_saves?.value ?? 0)
                      }
                      selfHealedTrendPct={(() => {
                        const s = autofixStats();
                        if (!s) return 0;
                        const cur = s.autofix_saves.value + (s.fallback_saves?.value ?? 0);
                        const prev = s.autofix_saves.previous + (s.fallback_saves?.previous ?? 0);
                        if (prev === 0) return 0;
                        return Math.max(
                          -999,
                          Math.min(999, Math.round(((cur - prev) / prev) * 100)),
                        );
                      })()}
                      selfHealedTimeseries={selfHealedTs()}
                      costValue={o().summary.cost_today.value}
                      costTrendPct={o().summary.cost_today.trend_pct}
                      costInfoTooltip="Actual API key costs only. Subscription usage is not included."
                      tokensValue={o().summary.tokens_today.value}
                      tokensTrendPct={o().summary.tokens_today.trend_pct}
                      range={effectiveChartRange()}
                      requestStatusTimeseries={
                        requestsGroup() === 'status' ? requestStatusTs() : undefined
                      }
                      agentRequestTimeseries={
                        requestsGroup() !== 'status'
                          ? (filteredAgentMessageTimeseries() ?? undefined)
                          : undefined
                      }
                      agentTimeseries={filteredAgentTimeseries() ?? undefined}
                      agentCostTimeseries={filteredAgentCostTimeseries() ?? undefined}
                      colorMap={agentColorMap()}
                      loadError={
                        chartView() === 'selfheal' ||
                        (chartView() === 'requests' && requestsGroup() === 'status')
                          ? requestStatusTs.error
                          : usageTimeseries.error
                      }
                      seriesFilters={
                        <>
                          <Show when={chartView() === 'requests'}>
                            <button
                              class="chart-card__filter-btn"
                              classList={{
                                'chart-card__filter-btn--active': requestsGroup() === 'status',
                              }}
                              onClick={() => setGroupBy('status')}
                            >
                              By request status
                            </button>
                            <button
                              class="chart-card__filter-btn"
                              classList={{
                                'chart-card__filter-btn--active': requestsGroup() === 'agent',
                              }}
                              onClick={() => setGroupBy('agent')}
                            >
                              By key
                            </button>
                            {tagGroupButtons()}
                          </Show>
                          <Show when={chartView() !== 'requests'}>
                            <button
                              class="chart-card__filter-btn"
                              classList={{
                                'chart-card__filter-btn--active': usageGroup() === 'provider',
                              }}
                              onClick={() => setGroupBy('provider')}
                            >
                              By provider
                            </button>
                            <button
                              class="chart-card__filter-btn"
                              classList={{
                                'chart-card__filter-btn--active': usageGroup() === 'agent',
                              }}
                              onClick={() => setGroupBy('agent')}
                            >
                              By key
                            </button>
                            {tagGroupButtons()}
                          </Show>
                          <Show when={chartView() !== 'requests' || requestsGroup() !== 'status'}>
                            <div style="min-width: 140px;">
                              <FilterSelect
                                noun={
                                  effectiveGroup() === PLATFORM_GROUP
                                    ? 'platforms'
                                    : groupTagName() !== null
                                      ? 'values'
                                      : effectiveGroup() === 'provider'
                                        ? 'providers'
                                        : 'keys'
                                }
                                items={allAgents()}
                                selected={effectiveSelected()}
                                colorMap={agentColorMap()}
                                onToggle={toggleAgent}
                                onSelectAll={() => setAllAgents(true)}
                                onUnselectAll={() => setAllAgents(false)}
                              />
                            </div>
                          </Show>
                        </>
                      }
                    />
                  );
                })()}

                {/* "Error classes by frequency" stays unmounted until the backend has
                  real error_class data (see the preservation spec in tests/components). */}

                {/* Stat cards removed — info is in Provider connections + Keys tables below */}
              </>
            ),
            /* ── 4. Recent Requests (full width) ──────────────────────────── */
            recent_requests: () => (
              <>
                <div class="panel scroll-panel" style="margin-bottom: 24px;">
                  <div
                    class="panel__title"
                    style="display: flex; justify-content: space-between; align-items: center;"
                  >
                    Recent Requests
                    <A
                      href={`/messages?range=${effectiveChartRange()}${tagFilterQuery(tagFilters())}`}
                      class="view-more-link"
                    >
                      View more
                    </A>
                  </div>
                  <div class="scroll-panel__body" onScroll={toggleScrollFade}>
                    {(() => {
                      const cols = (): MessageColumnKey[] => {
                        const at = COMPACT_COLUMNS.indexOf('model');
                        return [
                          ...COMPACT_COLUMNS.slice(0, at),
                          'agent' as const,
                          ...COMPACT_COLUMNS.slice(at),
                        ];
                      };
                      return (
                        <Show
                          when={recentRequests()}
                          fallback={
                            <Show
                              when={recentRequestsResult.error}
                              fallback={<PanelRowsSkeleton />}
                            >
                              <ErrorState
                                error={recentRequestsResult.error}
                                onRetry={refetchRecentRequests}
                              />
                            </Show>
                          }
                        >
                          {(items) => (
                            <MessageTable
                              items={items()}
                              columns={cols()}
                              customProviderName={() => undefined}
                              agentPlatformLookup={keyPlatformLookup}
                              expandable
                              onRowSelect={(id) => navigate(`/messages?request=${id}`)}
                            />
                          )}
                        </Show>
                      );
                    })()}
                  </div>
                </div>
              </>
            ),
            /* ── 5. Model usage (full width) ────────────────────────────── */
            model_usage: () => (
              <>
                <div class="panel scroll-panel" style="margin-bottom: 24px;">
                  <div class="panel__title">Model usage</div>
                  <div class="scroll-panel__body" onScroll={toggleScrollFade}>
                    <table class="data-table">
                      <thead>
                        <tr>
                          <th>Model</th>
                          <th style="text-align: right;">Tokens</th>
                          <th style="text-align: right;">Share</th>
                          <th style="text-align: right;">Est. cost</th>
                          <th class="rel-col">
                            Total attempts
                            <InfoTooltip text={totalAttemptsTooltip(true)} />
                          </th>
                          <th class="rel-col">
                            Success rate
                            <InfoTooltip text={MODEL_SUCCESS_RATE_TOOLTIP} />
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <Show when={modelUsage() === undefined}>
                          <tr>
                            <td colspan="6">
                              <Show when={modelUsageResult.error} fallback={<PanelRowsSkeleton />}>
                                <ErrorState
                                  error={modelUsageResult.error}
                                  onRetry={refetchModelUsage}
                                />
                              </Show>
                            </td>
                          </tr>
                        </Show>
                        <For each={(modelUsage() ?? []).slice(0, 10)}>
                          {(row) => (
                            <tr>
                              <td>
                                <div style="display: flex; align-items: center; gap: 6px;">
                                  {(() => {
                                    const isCustom = row.provider?.startsWith('custom:') === true;
                                    if (isCustom) {
                                      const name = row.custom_provider_name ?? undefined;
                                      return (
                                        customProviderLogo(
                                          name ?? '',
                                          16,
                                          undefined,
                                          row.model,
                                        ) ?? (
                                          <span
                                            class="provider-card__logo-letter"
                                            title={name}
                                            style={{
                                              background: customProviderColor(name ?? ''),
                                              width: '16px',
                                              height: '16px',
                                              'font-size': '9px',
                                              'flex-shrink': '0',
                                              'border-radius': '50%',
                                            }}
                                          >
                                            {(name ?? stripCustomPrefix(row.model))
                                              .charAt(0)
                                              .toUpperCase()}
                                          </span>
                                        )
                                      );
                                    }
                                    return row.provider ? (
                                      <span style="position: relative; flex-shrink: 0; display: flex; align-items: center; width: 14px; height: 14px;">
                                        {providerIcon(row.provider, 16)}
                                        {authBadgeFor(row.auth_type, 12)}
                                      </span>
                                    ) : null;
                                  })()}
                                  <span style="font-weight: 500; color: hsl(var(--foreground));">
                                    {row.model.startsWith('custom:')
                                      ? stripCustomPrefix(row.model)
                                      : row.display_name || row.model}
                                  </span>
                                </div>
                              </td>
                              <td style="text-align: right; font-variant-numeric: tabular-nums;">
                                {formatNumber(row.tokens)}
                              </td>
                              <td style="text-align: right;">
                                <div style="display: flex; align-items: center; gap: 8px; justify-content: flex-end;">
                                  <div style="width: 60px; height: 6px; background: hsl(var(--muted)); border-radius: 3px; overflow: hidden;">
                                    <div
                                      style={{
                                        width: `${row.share_pct}%`,
                                        height: '100%',
                                        background: 'hsl(var(--success))',
                                        'border-radius': '3px',
                                      }}
                                    />
                                  </div>
                                  <span style="color: hsl(var(--muted-foreground)); font-size: var(--font-size-xs);">
                                    {row.share_pct}%
                                  </span>
                                </div>
                              </td>
                              <td style="text-align: right; font-variant-numeric: tabular-nums;">
                                {costLabel(row.estimated_cost, row.auth_type)}
                              </td>
                              {(() => {
                                const rel = () =>
                                  modelReliability()?.find((r) => r.model === row.model);
                                return (
                                  <>
                                    <td class="rel-col">
                                      <Show when={rel()} fallback="—">
                                        {formatNumber(rel()!.attempts)}
                                      </Show>
                                    </td>
                                    <td class="rel-col">
                                      {(() => {
                                        const rate = rel() ? attemptSuccessRate(rel()!) : null;
                                        return rate == null ? '—' : `${(rate * 100).toFixed(1)}%`;
                                      })()}
                                    </td>
                                  </>
                                );
                              })()}
                            </tr>
                          )}
                        </For>
                        <Show when={modelUsage()?.length === 0}>
                          <tr>
                            <td
                              colspan="3"
                              style="text-align: center; color: hsl(var(--muted-foreground)); padding: 24px 0;"
                            >
                              No model data yet
                            </td>
                          </tr>
                        </Show>
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ),
            /* ── 6. Provider connections (full width) ────────────────────── */
            providers: () => (
              <>
                <div class="panel scroll-panel" style="margin-bottom: 24px;">
                  <div class="panel__title">Provider connections</div>
                  <div class="scroll-panel__body" onScroll={toggleScrollFade}>
                    <table class="data-table">
                      <thead>
                        <tr>
                          <th>Provider</th>
                          <th>Connection name</th>
                          <th>Type</th>
                          <th>Status</th>
                          <th class="rel-col">
                            Total attempts
                            <InfoTooltip text={totalAttemptsTooltip(true)} />
                          </th>
                          <th class="rel-col">
                            Failed attempts
                            <InfoTooltip text="Attempts this connection failed on the filtered period. Click a count to see the requests holding them." />
                          </th>
                          <th class="rel-col">
                            Success rate
                            <InfoTooltip text={CONNECTION_SUCCESS_RATE_TOOLTIP} />
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <For
                          each={providerList().flatMap((group) =>
                            (group.connections.length
                              ? group.connections
                              : [{ id: '', label: 'Default', is_active: false }]
                            ).map((connection) => ({ group, connection })),
                          )}
                        >
                          {({ group, connection }) => {
                            const isActive = () => connection.is_active;
                            return (
                              <tr
                                style="cursor: pointer;"
                                onClick={() => {
                                  if (connection.id)
                                    navigate(`/models/connections/${connection.id}`);
                                }}
                                onKeyDown={(event) => {
                                  if (event.target !== event.currentTarget || !connection.id)
                                    return;
                                  if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    navigate(`/models/connections/${connection.id}`);
                                  }
                                }}
                                tabindex={connection.id ? 0 : undefined}
                              >
                                <td>
                                  <div style="display: flex; align-items: center; gap: 8px;">
                                    {(() => {
                                      const isCustom = group.provider.startsWith('custom:');
                                      const customName = isCustom
                                        ? (group.display_name ?? null)
                                        : null;
                                      const prov = PROVIDERS.find((p) => p.id === group.provider);
                                      const displayName =
                                        prov?.name ?? customName ?? group.provider;
                                      return (
                                        <>
                                          <span style="flex-shrink: 0; display: flex; align-items: center;">
                                            {providerIcon(group.provider, 20) ??
                                              (isCustom
                                                ? customProviderLogo(customName ?? '', 20)
                                                : null) ??
                                              (isCustom ? (
                                                <span
                                                  style={{
                                                    display: 'inline-flex',
                                                    'align-items': 'center',
                                                    'justify-content': 'center',
                                                    width: '20px',
                                                    height: '20px',
                                                    'border-radius': '4px',
                                                    'font-size': '11px',
                                                    'font-weight': '600',
                                                    color: 'white',
                                                    background: customProviderColor(
                                                      customName ?? '',
                                                    ),
                                                  }}
                                                >
                                                  {(customName ?? displayName)
                                                    .charAt(0)
                                                    .toUpperCase()}
                                                </span>
                                              ) : null)}
                                          </span>
                                          <span style="font-weight: 500; color: hsl(var(--foreground));">
                                            {displayName}
                                          </span>
                                          {isCustom && (
                                            <span style="font-size: 10px; font-weight: 500; color: hsl(var(--muted-foreground)); background: hsl(var(--muted)); padding: 1px 6px; border-radius: var(--radius-sm);">
                                              custom
                                            </span>
                                          )}
                                        </>
                                      );
                                    })()}
                                  </div>
                                </td>
                                <td style="color: hsl(var(--muted-foreground));">
                                  {connection.label || 'Default'}
                                </td>
                                <td>
                                  <span
                                    style={{
                                      'font-size': 'var(--font-size-xs)',
                                      'font-weight': '500',
                                      color: 'hsl(var(--muted-foreground))',
                                    }}
                                  >
                                    {authLabel(group.auth_type)}
                                  </span>
                                </td>
                                <td>
                                  <Show
                                    when={isActive()}
                                    fallback={
                                      <span style="display: inline-flex; padding: 2px 8px; border-radius: var(--radius-sm); background: hsl(var(--muted)); color: hsl(var(--muted-foreground)); font-size: var(--font-size-xs); font-weight: 500;">
                                        Inactive
                                      </span>
                                    }
                                  >
                                    <span style="display: inline-flex; padding: 2px 8px; border-radius: var(--radius-sm); background: hsl(var(--success)); color: white; font-size: var(--font-size-xs); font-weight: 600;">
                                      Active
                                    </span>
                                  </Show>
                                </td>
                                {(() => {
                                  const rel = () =>
                                    connectionReliability(
                                      providerReliability(),
                                      group.provider,
                                      group.auth_type,
                                      connection,
                                    );
                                  return (
                                    <>
                                      <td class="rel-col">
                                        <Show when={rel()} fallback="—">
                                          {formatNumber(rel()!.attempts)}
                                        </Show>
                                      </td>
                                      <td class="rel-col">
                                        {(() => {
                                          const r = rel();
                                          const failed =
                                            r && r.succeeded != null
                                              ? r.attempts - r.succeeded
                                              : null;
                                          if (failed == null) return '—';
                                          if (failed === 0 || !connection.id)
                                            return formatNumber(failed);
                                          return (
                                            <a
                                              class="count-link"
                                              href={`/messages?connections=${encodeURIComponent(connection.id)}&range=${effectiveChartRange()}&attempts=has_failed${tagFilterQuery(tagFilters())}`}
                                              title="View the requests holding these failed attempts"
                                              onClick={(e) => {
                                                // The row navigates to the connection; this cell
                                                // drills into the Requests log instead.
                                                e.preventDefault();
                                                e.stopPropagation();
                                                navigate(
                                                  `/messages?connections=${encodeURIComponent(connection.id)}&range=${effectiveChartRange()}&attempts=has_failed${tagFilterQuery(tagFilters())}`,
                                                );
                                              }}
                                            >
                                              {formatNumber(failed)}
                                            </a>
                                          );
                                        })()}
                                      </td>
                                      <td class="rel-col">
                                        {(() => {
                                          const rate = rel() ? attemptSuccessRate(rel()!) : null;
                                          return rate == null ? '—' : `${(rate * 100).toFixed(1)}%`;
                                        })()}
                                      </td>
                                    </>
                                  );
                                })()}
                              </tr>
                            );
                          }}
                        </For>
                        <Show when={showRemoved()}>
                          <For each={removedList()}>
                            {(connection) => (
                              <RemovedConnectionRow
                                connection={connection}
                                onOpen={(id) =>
                                  navigate(
                                    `/messages?connections=${encodeURIComponent(id)}&range=${effectiveChartRange()}${tagFilterQuery(tagFilters())}`,
                                  )
                                }
                              />
                            )}
                          </For>
                        </Show>
                        <Show when={removedList().length > 0}>
                          <RemovedConnectionsToggle
                            list={removedList()}
                            shown={showRemoved()}
                            onToggle={() => setShowRemoved((shown) => !shown)}
                          />
                        </Show>
                        <Show when={providerList().length === 0}>
                          <tr>
                            <td
                              colspan="7"
                              style="text-align: center; color: hsl(var(--muted-foreground)); padding: 24px 0;"
                            >
                              No connections yet
                            </td>
                          </tr>
                        </Show>
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ),
            /* ── 7. Keys (full width) ──────────────────────────────── */
            keys: () => (
              <>
                <div class="panel scroll-panel" style="margin-bottom: 24px;">
                  <div class="panel__title">Keys</div>
                  <div class="scroll-panel__body" onScroll={toggleScrollFade}>
                    <table class="data-table">
                      <thead>
                        <tr>
                          <th>Key</th>
                          <th>Tags</th>
                          <th>Usage</th>
                          <th class="rel-col">
                            Total requests
                            <InfoTooltip text={HARNESS_TOTAL_REQUESTS_TOOLTIP} />
                          </th>
                          <th class="rel-col">Recovered requests</th>
                          <th class="rel-col">
                            Success rate
                            <InfoTooltip text={HARNESS_SUCCESS_RATE_TOOLTIP} />
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={sortedAgents()}>
                          {(agent) => {
                            const icon = keyIcon(agent.agent_platform, agent.agent_category);
                            return (
                              <tr
                                style="cursor: pointer;"
                                onClick={(event) => {
                                  // A tag chip in the row opens its tag page instead.
                                  if ((event.target as HTMLElement).closest('a')) return;
                                  navigate(`/keys/${encodeURIComponent(agent.agent_name)}`);
                                }}
                                onKeyDown={(event) => {
                                  if (event.target !== event.currentTarget) return;
                                  if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    navigate(`/keys/${encodeURIComponent(agent.agent_name)}`);
                                  }
                                }}
                                tabindex="0"
                              >
                                <td>
                                  <div style="display: flex; align-items: center; gap: 8px;">
                                    <Show when={icon}>
                                      <img
                                        src={icon!}
                                        alt=""
                                        width="20"
                                        height="20"
                                        class="platform-icon"
                                        style="flex-shrink: 0;"
                                      />
                                    </Show>
                                    <span style="font-weight: 500; color: hsl(var(--foreground));">
                                      {agent.display_name || agent.agent_name}
                                    </span>
                                  </div>
                                </td>
                                <td class="workspace-table__tags">
                                  <TagChips tags={agent.tags} max={3} />
                                </td>
                                <td>
                                  {(() => {
                                    const usage = () => harnessUsageFor(agent.agent_name);
                                    return (
                                      <div style="display: flex; align-items: center; gap: 8px;">
                                        {/* A fixed slot, so "0 tokens" lines up with the keys that have a sparkline */}
                                        <span style="flex-shrink: 0; width: 60px; height: 24px;">
                                          <Show when={(usage()?.spark ?? []).length > 0}>
                                            <Sparkline
                                              data={usage()!.spark}
                                              width={60}
                                              height={24}
                                            />
                                          </Show>
                                        </span>
                                        <span style="font-variant-numeric: tabular-nums;">
                                          {formatNumber(usage()?.total ?? 0)} tokens
                                        </span>
                                      </div>
                                    );
                                  })()}
                                </td>
                                <td class="rel-col">
                                  {(() => {
                                    const rel = agentReliability()?.find(
                                      (r) => r.agent_name === agent.agent_name,
                                    );
                                    const link = `/messages?agent=${encodeURIComponent(agent.agent_name)}&range=${effectiveChartRange()}${tagFilterQuery(tagFilters())}`;
                                    // No request: a plain dash like the other columns, not a link to an empty list.
                                    if (!rel?.requests) return '—';
                                    return (
                                      <a
                                        class="count-link"
                                        href={link}
                                        title="View this key's requests"
                                        onClick={(e) => {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          navigate(link);
                                        }}
                                      >
                                        {formatNumber(rel?.requests ?? 0)}
                                      </a>
                                    );
                                  })()}
                                </td>
                                {(() => {
                                  const rel = () =>
                                    agentReliability()?.find(
                                      (r) => r.agent_name === agent.agent_name,
                                    );
                                  return (
                                    <>
                                      <td class="rel-col">
                                        <Show when={rel()} fallback="—">
                                          {(() => {
                                            // Recovered = successful requests holding a
                                            // recovery attempt (autofix or fallback).
                                            const link = `/messages?agent=${encodeURIComponent(agent.agent_name)}&range=${effectiveChartRange()}&status=ok&trigger=autofix,fallback${tagFilterQuery(tagFilters())}`;
                                            return (
                                              <a
                                                class="count-link"
                                                href={link}
                                                title="View this key's recovered requests"
                                                onClick={(e) => {
                                                  e.preventDefault();
                                                  e.stopPropagation();
                                                  navigate(link);
                                                }}
                                              >
                                                {formatNumber(selfHealedCount(rel()!))}
                                              </a>
                                            );
                                          })()}
                                        </Show>
                                      </td>
                                      <td class="rel-col">
                                        {(() => {
                                          const rate = rel() ? successRate(rel()!) : null;
                                          return rate == null ? '—' : `${(rate * 100).toFixed(1)}%`;
                                        })()}
                                      </td>
                                    </>
                                  );
                                })()}
                              </tr>
                            );
                          }}
                        </For>
                        <Show when={agentList().length === 0}>
                          <tr>
                            <td
                              colspan="6"
                              style="text-align: center; color: hsl(var(--muted-foreground)); padding: 24px 0;"
                            >
                              No keys yet
                            </td>
                          </tr>
                        </Show>
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ),
          }}
        />
      </Show>
    </div>
  );
};

export default GlobalOverview;
