import { For, type Component } from 'solid-js';
import SkeletonRows from './SkeletonRows.jsx';
import SkeletonText from './SkeletonText.jsx';

/** Rows drawn while the connections load. The panel is collapsed like the real
 *  one, so it takes the height of a list with more than six connections. */
const SKELETON_ROWS = 10;

interface ProviderConnectionsSkeletonProps {
  heading: string;
  /** Heading of the cost column. Only the usage-based page has one. */
  metricHeading?: string;
}

/** Stands in for the stat cards and the connected list of a provider page. */
const ProviderConnectionsSkeleton: Component<ProviderConnectionsSkeletonProps> = (props) => {
  const cards = () => [
    ...(props.metricHeading ? ['Total API cost (30d)'] : []),
    'Total attempts (30d)',
    'Success rate (30d)',
  ];
  const columns = () => [
    'Provider',
    'Connection',
    'Status',
    'Usage (30d)',
    ...(props.metricHeading ? [props.metricHeading] : []),
    'Total attempts (30d)',
    'Success rate (30d)',
    'Last used',
  ];

  return (
    <div role="status" aria-label="Loading connections">
      <div
        class="overview-stats"
        classList={{ 'overview-stats--3': !props.metricHeading }}
        style="margin-bottom: 24px;"
      >
        <For each={cards()}>
          {(label) => (
            <div class="overview-stat-card">
              <span class="overview-stat-card__label">{label}</span>
              <div class="overview-stat-card__value-row">
                <span class="overview-stat-card__value">
                  <SkeletonText width="72px" />
                </span>
              </div>
            </div>
          )}
        </For>
      </div>
      <h2 style="font-size: var(--font-size-base); font-weight: 600; color: hsl(var(--foreground)); margin-bottom: 12px;">
        {props.heading}
      </h2>
      <div
        class="panel connections-panel connections-panel--collapsed"
        style="padding: 0; margin-bottom: 24px;"
      >
        <div class="connections-panel__viewport">
          <div class="connections-panel__body" style="overflow-y: hidden;">
            <table class="data-table" style="width: 100%;">
              <thead>
                <tr>
                  <For each={columns()}>{(column) => <th>{column}</th>}</For>
                  <th>
                    <span class="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                <SkeletonRows
                  rows={SKELETON_ROWS}
                  widths={[...columns().map(() => '70%'), '32px']}
                  lineHeight="2rem"
                />
              </tbody>
            </table>
          </div>
        </div>
        {/* Holds the place of the "Show all" button of a collapsed list. */}
        <button
          type="button"
          class="connections-panel__toggle"
          style="pointer-events: none;"
          disabled
          aria-hidden="true"
        >
          <span>
            <SkeletonText width="140px" />
          </span>
        </button>
      </div>
    </div>
  );
};

export default ProviderConnectionsSkeleton;
