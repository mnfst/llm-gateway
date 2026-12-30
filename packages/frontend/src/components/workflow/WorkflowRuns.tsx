import { A } from '@solidjs/router';
import { For, Match, Show, Switch, createMemo, createSignal, type Component } from 'solid-js';
import type { WorkflowOutcome, WorkflowRunRecord } from 'manifest-shared';
import type { RunNames } from '../../services/workflow-run-display.js';
import ErrorState from '../ErrorState.jsx';
import SkeletonRows from '../SkeletonRows.jsx';
import { Segmented } from './WorkflowFields.js';
import WorkflowRunRow from './WorkflowRunRow.js';
import '../../styles/tags.css';

interface Props {
  runs: WorkflowRunRecord[];
  /** True until the first list of requests has come. */
  loading: boolean;
  /** Set when the list could not be read. */
  error?: unknown;
  /** True once the steps of the key were saved: its requests are listed from then on. */
  saved: boolean;
  /** What gives a run its names: the steps on the canvas and the routes of the key. */
  names: RunNames;
  selectedId: string | null;
  /** The ids of the steps on the canvas. */
  stepIds: ReadonlySet<string>;
  /** Where every request of the key is listed. */
  requestsHref: string;
  onSelect: (run: WorkflowRunRecord | null) => void;
  onRefresh: () => void;
  onOpenRequest: (requestId: string) => void;
}

type RunFilter = 'all' | WorkflowOutcome;

/** How many requests the list shows before "Show more". */
export const RUNS_SHOWN = 15;

const FILTERS: { value: RunFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'model', label: 'Passed' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'review', label: 'Held for review' },
  { value: 'error', label: 'Failed' },
];

const EMPTY_FILTER: Record<WorkflowOutcome, string> = {
  model: 'None of the latest requests passed.',
  blocked: 'None of the latest requests was blocked.',
  review: 'None of the latest requests was held for review.',
  error: 'None of the latest requests failed.',
};

/** True when a step the run took is no longer on the canvas. */
function isStale(run: WorkflowRunRecord, stepIds: ReadonlySet<string>): boolean {
  return run.result.steps.some((step) => !stepIds.has(step.nodeId));
}

const RunsHead: Component = () => (
  <thead>
    <tr>
      <th>Status</th>
      <th>Date</th>
      <th>Steps</th>
      <th>Route</th>
      <th class="wf-runs__num">Time in steps</th>
    </tr>
  </thead>
);

interface TableProps extends Props {
  shown: WorkflowRunRecord[];
}

const RunsTable: Component<TableProps> = (props) => (
  <div class="data-table-scroll">
    <table class="data-table wf-runs__table">
      <RunsHead />
      <tbody>
        <Show
          when={!props.loading}
          fallback={<SkeletonRows rows={3} widths={['72px', '120px', '260px', '140px', '64px']} />}
        >
          <For each={props.shown}>
            {(run) => (
              <WorkflowRunRow
                run={run}
                names={props.names}
                selected={props.selectedId === run.id}
                stale={isStale(run, props.stepIds)}
                onSelect={props.onSelect}
                onOpenRequest={props.onOpenRequest}
              />
            )}
          </For>
        </Show>
      </tbody>
    </table>
  </div>
);

/** What the list says when it has no request to show. */
function emptyCopy(saved: boolean): string {
  return saved
    ? 'No request has gone through these steps yet. Send one with this key to see it here.'
    : 'Requests are listed here once the steps are saved. Until then they are in the Requests log.';
}

/** The rest of the list, and the way to every request of the key. */
const RunsFooter: Component<{ hidden: number; href: string; onMore: () => void }> = (props) => (
  <footer class="wf-runs__footer">
    <Show when={props.hidden > 0}>
      <button type="button" class="btn btn--ghost btn--sm" onClick={() => props.onMore()}>
        Show {props.hidden} more
      </button>
    </Show>
    <A class="wf-runs__all" href={props.href}>
      View all requests
    </A>
  </footer>
);

/** The latest real requests and what the steps did with each. */
const WorkflowRuns: Component<Props> = (props) => {
  const [filter, setFilter] = createSignal<RunFilter>('all');
  const [more, setMore] = createSignal(false);
  // "Failed" is only offered once a request failed: most lists never need it.
  const filters = createMemo(() =>
    FILTERS.filter(
      (option) => option.value !== 'error' || props.runs.some((r) => r.result.outcome === 'error'),
    ),
  );
  const matching = createMemo(() =>
    props.runs.filter((run) => filter() === 'all' || run.result.outcome === filter()),
  );
  const shown = () => (more() ? matching() : matching().slice(0, RUNS_SHOWN));
  const hidden = () => matching().length - shown().length;
  const choose = (next: RunFilter) => {
    setFilter(next);
    setMore(false);
  };
  return (
    <section class="panel wf-runs" aria-label="Recent requests" aria-busy={props.loading}>
      <header class="wf-runs__header">
        <h3 class="panel__title wf-runs__title">Recent requests</h3>
        <div class="wf-runs__actions">
          <Show when={props.runs.length > 0}>
            <Segmented label="Show" value={filter()} options={filters()} onChange={choose} />
          </Show>
          <button type="button" class="btn btn--outline btn--sm" onClick={props.onRefresh}>
            Refresh
          </button>
        </div>
      </header>
      <Switch fallback={<RunsTable {...props} shown={shown()} />}>
        <Match when={props.error !== undefined && props.runs.length === 0}>
          <ErrorState
            title="The recent requests could not be loaded"
            error={props.error}
            onRetry={props.onRefresh}
          />
        </Match>
        <Match when={!props.loading && props.runs.length === 0}>
          <p class="wf-runs__empty">{emptyCopy(props.saved)}</p>
        </Match>
        <Match when={!props.loading && matching().length === 0}>
          <p class="wf-runs__empty">{EMPTY_FILTER[filter() as WorkflowOutcome]}</p>
        </Match>
      </Switch>
      <RunsFooter hidden={hidden()} href={props.requestsHref} onMore={() => setMore(true)} />
    </section>
  );
};

export default WorkflowRuns;
