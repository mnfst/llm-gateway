import { A } from '@solidjs/router';
import { createMemo, createSignal, For, Show, type Component } from 'solid-js';
import {
  keyUsesModel,
  MODEL_OVERVIEW_RANGES,
  type ModelItem,
  type ModelKey,
  type ModelOverviewRange,
  type ModelOverviewTotals,
  type StoreOffer,
} from 'manifest-shared';
import { getModelOverview } from '../../services/api/store.js';
import { connectionTitle } from '../../services/connections.js';
import { formatCost, formatNumber, formatTimeAgo } from '../../services/formatters.js';
import { keyIcon } from '../../services/key-icon.js';
import { routeUseText, servedBy } from '../../services/model-product.js';
import { createPageLayout } from '../../services/page-layout.js';
import { routingHref } from '../../services/route-highlight.js';
import { createSafeResource } from '../../services/safe-resource.js';
import type { StoreData } from '../../services/store-data.js';
import { LayoutBar, PageGrid, PageOptionsMenu } from '../PageLayoutControls.jsx';
import Select from '../Select.jsx';
import UnifiedChartCard, { type ChartTab } from '../UnifiedChartCard.jsx';
import '../../styles/analytics-overview.css';
import '../../styles/charts.css';

const RANGE_LABELS: Record<ModelOverviewRange, string> = {
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
};
const ALL = '';
const NONE = '—';

/** Dollars for what was paid per use, else the tokens a plan or a local model served. */
export function spendText(usage: Pick<ModelOverviewTotals, 'cost_usd' | 'tokens'>): string {
  if (usage.cost_usd !== null) return formatCost(usage.cost_usd) ?? NONE;
  return usage.tokens > 0 ? `${formatNumber(usage.tokens)} tokens` : NONE;
}

interface Props {
  item: ModelItem;
  /** The offer the page is about: the usage is then what its provider served, paid its way. */
  offer?: StoreOffer;
  keys: ModelKey[];
  store: StoreData;
  /** The connection the usage is narrowed to, '' for all of them. */
  connection: () => string;
  onConnection: (id: string) => void;
  onReplace: () => void;
}

/**
 * What the account does with one model: figures, a chart and its keys, for a
 * window, one connection or one key. Its blocks are arranged like the Overview.
 */
const ModelUsage: Component<Props> = (props) => {
  const layout = createPageLayout('model_overview');
  const [range, setRange] = createSignal<ModelOverviewRange>('30d');
  const [agent, setAgent] = createSignal(ALL);
  const [chart, setChart] = createSignal<ChartTab>('requests');
  const [overview] = createSafeResource(
    () => ({
      id: props.item.id,
      range: range(),
      provider: props.offer?.provider,
      auth_type: props.offer?.auth_type,
      connection: props.connection(),
      agent: agent(),
    }),
    ({ id, ...filter }) => getModelOverview(id, filter),
  );
  const data = () => overview.latest;

  const connections = createMemo(() => {
    const all = props.store.connections();
    const ids = new Set([
      ...(props.offer ? [props.offer] : props.item.offers).flatMap((offer) =>
        offer.connections.map(({ id }) => id),
      ),
      ...props.store
        .usageOf(props.item.id)
        .filter((row) => !props.offer || servedBy(props.offer, row.provider, row.auth_type))
        .flatMap((row) => row.connection_id ?? []),
      ...(props.connection() ? [props.connection()] : []),
    ]);
    return [...ids].map((id) => {
      const found = all.find((connection) => connection.id === id);
      return { value: id, label: found ? connectionTitle(found, all) : 'A removed connection' };
    });
  });
  const displayName = (name: string) =>
    props.keys.find((key) => key.name === name)?.display_name ?? name;

  /** The keys that depend on the model, then the ones that only used it in the window. */
  const rows = createMemo(() => {
    const used = new Map((data()?.keys ?? []).map((key) => [key.name, key]));
    const using = props.keys.filter(keyUsesModel).filter((key) => !agent() || key.name === agent());
    const known = new Set(using.map((key) => key.name));
    return [
      ...using.map((key) => ({ name: key.name, key, usage: used.get(key.name) })),
      ...[...used.values()]
        .filter((usage) => !known.has(usage.name))
        .map((usage) => ({
          name: usage.name,
          key: props.keys.find((key) => key.name === usage.name),
          usage,
        })),
    ];
  });
  const using = () => props.keys.filter(keyUsesModel).length;
  const series = (points: 'attempts' | 'tokens' | 'cost') => {
    const found = data()?.series;
    return found && { agents: found.keys.map(displayName), timeseries: named(found[points]) };
  };
  /** The chart names its series by what a key is called, not by its id. */
  const named = (points: Record<string, number | string>[]) =>
    points.map((point) =>
      Object.fromEntries(
        Object.entries(point).map(([key, value]) => [
          key === 'hour' || key === 'date' ? key : displayName(key),
          value,
        ]),
      ),
    );

  return (
    <div class="model-usage">
      <div class="model-usage__filters">
        <Select
          label="Period"
          value={range()}
          onChange={(value) => setRange(value as ModelOverviewRange)}
          options={MODEL_OVERVIEW_RANGES.map((value) => ({ value, label: RANGE_LABELS[value] }))}
        />
        <Select
          label="Connection"
          value={props.connection()}
          onChange={props.onConnection}
          options={[{ value: ALL, label: 'All connections' }, ...connections()]}
        />
        <Select
          label="Key"
          value={agent()}
          onChange={setAgent}
          options={[
            { value: ALL, label: 'All keys' },
            ...props.keys.map((key) => ({ value: key.name, label: key.display_name })),
          ]}
        />
        <span class="model-usage__spacer" />
        <Show when={data()}>
          <PageOptionsMenu layout={layout} />
        </Show>
      </div>
      <Show when={overview.error}>
        <p role="alert">The usage of this model could not be loaded.</p>
      </Show>
      <Show when={data()} fallback={<span class="skeleton skeleton--text" />}>
        {(loaded) => (
          <>
            <LayoutBar layout={layout} />
            <PageGrid
              layout={layout}
              blocks={{
                stats: () => (
                  <div class="overview-stats model-usage__stats">
                    <Figure label="Attempts" value={formatNumber(loaded().totals.attempts)} />
                    <Figure
                      label="Succeeded"
                      value={
                        loaded().totals.attempts > 0
                          ? `${Math.round((loaded().totals.succeeded / loaded().totals.attempts) * 100)}%`
                          : NONE
                      }
                    />
                    <Figure label="Tokens" value={formatNumber(loaded().totals.tokens)} />
                    <Figure
                      label="Cost"
                      value={
                        loaded().totals.cost_usd === null
                          ? NONE
                          : (formatCost(loaded().totals.cost_usd!) ?? NONE)
                      }
                    />
                  </div>
                ),
                chart: () => (
                  <UnifiedChartCard
                    activeTab={chart()}
                    onTabChange={setChart}
                    requestsLabel="Attempts"
                    requestsValue={loaded().totals.attempts}
                    requestsTrendPct={0}
                    agentRequestTimeseries={series('attempts')}
                    costValue={loaded().totals.cost_usd ?? 0}
                    costTrendPct={0}
                    costInfoTooltip="Actual API key costs only. Subscription usage is not included."
                    agentCostTimeseries={series('cost')}
                    tokensValue={loaded().totals.tokens}
                    tokensTrendPct={0}
                    agentTimeseries={series('tokens')}
                    range={range()}
                  />
                ),
                keys: () => (
                  <div class="panel model-usage__keys">
                    <div class="panel__title model-usage__keys-title">
                      Keys
                      <Show when={using() > 0}>
                        <button
                          type="button"
                          class="btn btn--outline btn--sm"
                          onClick={() => props.onReplace()}
                        >
                          Replace it with another model…
                        </button>
                      </Show>
                    </div>
                    <Show
                      when={rows().length > 0}
                      fallback={
                        <p class="model-product__none">No key used this model in this period.</p>
                      }
                    >
                      <div class="model-usage__table" role="table" aria-label="Keys">
                        <div class="model-usage__row model-usage__row--head" role="row">
                          <span role="columnheader">Key</span>
                          <span role="columnheader">How it uses it</span>
                          <span role="columnheader" class="model-usage__number">
                            Attempts
                          </span>
                          <span role="columnheader" class="model-usage__number">
                            Spent
                          </span>
                          <span role="columnheader" class="model-usage__number">
                            Last used
                          </span>
                          <span role="columnheader">
                            <span class="sr-only">Manage</span>
                          </span>
                        </div>
                        <For each={rows()}>
                          {(row) => (
                            <A
                              class="model-usage__row"
                              role="row"
                              href={routingHref(row.name, row.key?.routes ?? [])}
                              title="Open its routing"
                            >
                              <span class="model-usage__key" role="cell">
                                <img
                                  src={keyIcon(row.key?.platform ?? null, null)}
                                  alt=""
                                  width="20"
                                  height="20"
                                />
                                <span class="model-usage__text">{displayName(row.name)}</span>
                              </span>
                              <span class="model-usage__text model-usage__muted" role="cell">
                                {howText(row.key) || NONE}
                              </span>
                              <span class="model-usage__number" role="cell">
                                {row.usage ? formatNumber(row.usage.attempts) : NONE}
                              </span>
                              <span class="model-usage__number" role="cell">
                                {row.usage ? spendText(row.usage) : NONE}
                              </span>
                              <span class="model-usage__number model-usage__muted" role="cell">
                                {(row.usage && formatTimeAgo(row.usage.last_used_at)) || NONE}
                              </span>
                              <span class="model-usage__manage" role="cell">
                                Manage
                              </span>
                            </A>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                ),
              }}
            />
          </>
        )}
      </Show>
    </div>
  );
};

const Figure: Component<{ label: string; value: string }> = (props) => (
  <div class="overview-stat-card">
    <span class="overview-stat-card__label">{props.label}</span>
    <div class="overview-stat-card__value-row">
      <span class="overview-stat-card__value">{props.value}</span>
    </div>
  </div>
);

/** In one line, every way a key depends on the model. */
export function howText(key: ModelKey | undefined): string {
  if (!key) return '';
  return [
    ...key.routes.map(routeUseText),
    ...key.redirects.map((from) => `Requests for ${from} come here`),
    ...(key.named
      ? [
          `Called by name, ${formatNumber(key.named.requests)} ${
            key.named.requests === 1 ? 'request' : 'requests'
          } in 30 days`,
        ]
      : []),
  ].join(' · ');
}

export default ModelUsage;
