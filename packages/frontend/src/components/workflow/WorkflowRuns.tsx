import { For, Show, type Component } from 'solid-js';
import type { WorkflowRunRecord, WorkflowTraceStep } from 'manifest-shared';
import type { AvailableModel } from '../../services/api.js';
import {
  formatMs,
  formatRunTime,
  runModelLabel,
  stepBlocked,
  stepOutcome,
  stepsCost,
} from '../../services/workflow-display.js';

interface Props {
  runs: WorkflowRunRecord[];
  models: AvailableModel[];
  selectedId: string | null;
  onSelect: (run: WorkflowRunRecord | null) => void;
  onRefresh: () => void;
}

function decision(step: WorkflowTraceStep): string {
  const outcome = stepOutcome(step) ?? step.output ?? '';
  return `${step.label || step.type}: ${outcome}`;
}

const TOLD: ReadonlySet<WorkflowTraceStep['type']> = new Set([
  'condition',
  'classifier',
  'guard',
  'restore',
  'block',
]);

/** The steps of a run that decided or changed something. */
function decisions(run: WorkflowRunRecord): WorkflowTraceStep[] {
  return run.result.steps.filter((s) => TOLD.has(s.type));
}

interface RowProps {
  run: WorkflowRunRecord;
  models: AvailableModel[];
  selected: boolean;
  onSelect: Props['onSelect'];
}

/** One request: when it ran, the branches it took, the model, how long the steps took. */
const RunRow: Component<RowProps> = (props) => (
  <button
    type="button"
    class="wf-run"
    classList={{ 'wf-run--selected': props.selected }}
    aria-pressed={props.selected}
    onClick={() => props.onSelect(props.selected ? null : props.run)}
  >
    <span class="wf-run__time">{formatRunTime(props.run.created_at)}</span>
    <span class="wf-run__path">
      <For each={decisions(props.run)}>
        {(step) => (
          <span
            class="wf-run__step"
            classList={{
              'wf-run__step--warn': typeof step.detail.failed === 'string',
              'wf-run__step--blocked': stepBlocked(step),
            }}
          >
            {decision(step)}
          </span>
        )}
      </For>
    </span>
    <span
      class="wf-run__model"
      classList={{ 'wf-run__model--blocked': props.run.result.outcome === 'blocked' }}
    >
      {runModelLabel(props.run.result, props.models)}
    </span>
    <span class="wf-run__duration">
      <Show when={stepsCost(props.run.result)}>{(cost) => <>{cost()} · </>}</Show>
      {formatMs(props.run.result.durationMs)}
    </span>
  </button>
);

/** The latest real requests and the path each one took. */
const WorkflowRuns: Component<Props> = (props) => (
  <section class="wf-runs" aria-label="Recent requests">
    <header class="wf-runs__header">
      <div>
        <h3 class="wf-runs__title">Recent requests</h3>
      </div>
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
      <ul class="wf-runs__list">
        <For each={props.runs}>
          {(run) => (
            <li>
              <RunRow
                run={run}
                models={props.models}
                selected={props.selectedId === run.id}
                onSelect={props.onSelect}
              />
            </li>
          )}
        </For>
      </ul>
    </Show>
  </section>
);

export default WorkflowRuns;
