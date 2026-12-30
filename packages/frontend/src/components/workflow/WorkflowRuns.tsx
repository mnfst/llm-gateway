import { For, Show, type Component } from 'solid-js';
import type { WorkflowRunRecord, WorkflowRunResult, WorkflowTraceStep } from 'manifest-shared';
import type { AvailableModel } from '../../services/api.js';
import { formatTime } from '../../services/formatters.js';
import {
  formatMs,
  runModelLabel,
  stepBlocked,
  stepOutcome,
  stepWarned,
  stepsCost,
} from '../../services/workflow-display.js';
import '../../styles/tags.css';

interface Props {
  runs: WorkflowRunRecord[];
  models: AvailableModel[];
  selectedId: string | null;
  onSelect: (run: WorkflowRunRecord | null) => void;
  onRefresh: () => void;
}

/** The pill of a run, in the words and colours of the Requests log. */
const STATUS: Record<WorkflowRunResult['outcome'], { label: string; tone: string }> = {
  model: { label: 'Passed', tone: 'ok' },
  blocked: { label: 'Blocked', tone: 'error' },
  review: { label: 'Held for review', tone: 'warning' },
  error: { label: 'Could not run', tone: 'error' },
};

/** Steps that decided or changed something; where a run ended is its status. */
const TOLD: ReadonlySet<WorkflowTraceStep['type']> = new Set([
  'condition',
  'classifier',
  'guard',
  'decision',
  'restore',
]);

function told(step: WorkflowTraceStep, steps: WorkflowTraceStep[]): string {
  const outcome = stepOutcome(step, steps) ?? step.output ?? '';
  return `${step.label || step.type}: ${outcome}`;
}

/** The model a run reached; a run stopped before one has none. */
function reached(result: WorkflowRunResult, models: AvailableModel[]): string {
  if (result.outcome === 'model') return runModelLabel(result, models);
  return result.outcome === 'error' && result.error ? result.error : '—';
}

interface RowProps {
  run: WorkflowRunRecord;
  models: AvailableModel[];
  selected: boolean;
  onSelect: Props['onSelect'];
}

/** One request: how it ended, when, what its steps said, the model, how long the steps took. */
const RunRow: Component<RowProps> = (props) => {
  const result = () => props.run.result;
  const toggle = () => props.onSelect(props.selected ? null : props.run);
  return (
    <tr
      class="wf-run msg-row--clickable"
      classList={{ 'msg-row--selected': props.selected }}
      aria-selected={props.selected}
      tabindex={0}
      onClick={toggle}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        toggle();
      }}
    >
      <td class="wf-run__status">
        <span class={`status-badge status-badge--${STATUS[result().outcome].tone}`}>
          {STATUS[result().outcome].label}
        </span>
      </td>
      <td class="wf-run__time">{formatTime(props.run.created_at)}</td>
      <td>
        <span class="tag-chips">
          <For each={result().steps.filter((step) => TOLD.has(step.type))}>
            {(step) => (
              <span
                class="tag-chip wf-run__step"
                classList={{
                  'wf-run__step--warn': stepWarned(step, result().steps),
                  'wf-run__step--blocked': stepBlocked(step, result().steps),
                }}
                title={told(step, result().steps)}
              >
                {told(step, result().steps)}
              </span>
            )}
          </For>
        </span>
      </td>
      <td class="wf-run__model">
        <span class="wf-run__model-name" title={reached(result(), props.models)}>
          {reached(result(), props.models)}
        </span>
      </td>
      <td class="wf-run__duration">
        <Show when={stepsCost(result())}>{(cost) => <>{cost()} · </>}</Show>
        {formatMs(result().durationMs)}
      </td>
    </tr>
  );
};

/** The latest real requests and what the workflow did with each. */
const WorkflowRuns: Component<Props> = (props) => (
  <section class="panel wf-runs" aria-label="Recent requests">
    <header class="wf-runs__header">
      <h3 class="panel__title wf-runs__title">Recent requests</h3>
      <button type="button" class="btn btn--outline btn--sm" onClick={props.onRefresh}>
        Refresh
      </button>
    </header>
    <Show
      when={props.runs.length > 0}
      fallback={
        <p class="wf-runs__empty">
          No request has gone through this workflow yet. Switch it on and send one.
        </p>
      }
    >
      <div class="data-table-scroll">
        <table class="data-table wf-runs__table">
          <thead>
            <tr>
              <th>Status</th>
              <th>Date</th>
              <th>Steps</th>
              <th>Model</th>
              <th class="wf-runs__num">Time in steps</th>
            </tr>
          </thead>
          <tbody>
            <For each={props.runs}>
              {(run) => (
                <RunRow
                  run={run}
                  models={props.models}
                  selected={props.selectedId === run.id}
                  onSelect={props.onSelect}
                />
              )}
            </For>
          </tbody>
        </table>
      </div>
    </Show>
  </section>
);

export default WorkflowRuns;
