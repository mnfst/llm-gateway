import { For, type Component } from 'solid-js';
import SkeletonRows from './SkeletonRows.jsx';
import SkeletonText from './SkeletonText.jsx';

const STAT_CARDS = [
  'Success rate',
  'Succeeded attempts',
  'Failed attempts',
  'Fallback retries',
  'Autofixed attempts',
];
const META_LABELS = ['Connection name:', 'Models:', 'First connection:', 'Last used:'];
const CHART_TABS = ['Attempts', 'Token usage'];
// The cost columns are left out: they depend on the connection being loaded.
const TABLES = [
  { title: 'Recent Requests', columns: ['Date', 'Request ID', 'Model', 'Tokens'] },
  { title: 'Models', columns: ['Model', 'Tokens', '% of total'] },
  {
    title: 'Keys',
    columns: [
      'Key',
      'Tokens (30d)',
      '% of total',
      'Total attempts (30d)',
      'Success rate (30d)',
      'Last used',
    ],
  },
];

const HeaderSkeleton: Component = () => (
  <div class="connection-detail__header">
    <div class="connection-detail__identity">
      <div class="connection-detail__title-row">
        <div class="connection-detail__title">
          <div class="skeleton" style="width: 32px; height: 32px; flex-shrink: 0;" />
          <div class="page-header__title">
            <span>
              <SkeletonText width="180px" />
            </span>
          </div>
        </div>
        <div class="skeleton" style="width: 64px; height: 28px;" />
      </div>
      <div class="connection-detail__meta">
        <For each={META_LABELS}>
          {(label) => (
            <span>
              <span style="font-weight: 600; color: hsl(var(--foreground));">{label}</span>{' '}
              <SkeletonText width="56px" />
            </span>
          )}
        </For>
      </div>
    </div>
    <div class="connection-detail__controls">
      <div class="skeleton" style="width: 130px; height: 32px;" />
      <div class="skeleton" style="width: 72px; height: 32px;" />
    </div>
  </div>
);

const ChartSkeleton: Component = () => (
  <div class="chart-card">
    <div class="chart-card__header">
      <For each={CHART_TABS}>
        {(label, index) => (
          <div class="chart-card__stat" classList={{ 'chart-card__stat--active': index() === 0 }}>
            <span class="chart-card__label">{label}</span>
            <div class="chart-card__value-row">
              <span class="chart-card__value">
                <SkeletonText width="70px" />
              </span>
            </div>
          </div>
        )}
      </For>
    </div>
    <div class="chart-card__subtitle">
      <span class="chart-card__subtitle-title">
        <SkeletonText width="90px" />
      </span>
    </div>
    <div class="chart-card__body">
      <div class="skeleton skeleton--rect" style="width: 100%; height: 260px;" />
    </div>
  </div>
);

/** Same blocks, in the same order, as a loaded provider connection page. */
const ConnectionDetailSkeleton: Component = () => (
  <div role="status" aria-label="Loading connection">
    <div style="margin-bottom: 24px;">
      <span style="font-size: var(--font-size-sm);">
        <SkeletonText width="105px" />
      </span>
    </div>
    <HeaderSkeleton />
    <div class="overview-stats overview-stats--5" style="margin-bottom: 16px;">
      <For each={STAT_CARDS}>
        {(label) => (
          <div class="overview-stat-card">
            <span class="overview-stat-card__label">{label}</span>
            <div class="overview-stat-card__value-row">
              <span class="overview-stat-card__value">
                <SkeletonText width="60px" />
              </span>
            </div>
          </div>
        )}
      </For>
    </div>
    <ChartSkeleton />
    <For each={TABLES}>
      {(table) => (
        <div class="panel scroll-panel" style="margin-bottom: 24px;">
          <div class="panel__title">{table.title}</div>
          <div class="scroll-panel__body">
            <table class="data-table">
              <thead>
                <tr>
                  <For each={table.columns}>{(column) => <th>{column}</th>}</For>
                </tr>
              </thead>
              <tbody>
                <SkeletonRows rows={5} widths={table.columns.map(() => '60%')} />
              </tbody>
            </table>
          </div>
        </div>
      )}
    </For>
  </div>
);

export default ConnectionDetailSkeleton;
