import { For, Show, type Component } from 'solid-js';
import type {
  WorkflowNodeType,
  WorkflowRunRecord,
  WorkflowRunResult,
  WorkflowTraceStep,
} from 'manifest-shared';
import { formatTime } from '../../services/formatters.js';
import { stepBlocked, stepOutcome, stepWarned } from '../../services/workflow-display.js';
import {
  formatMs,
  runErrorText,
  runModelLabel,
  runStatus,
  stepsCost,
  type RunNames,
} from '../../services/workflow-run-display.js';
import { WorkflowStepList } from './WorkflowRunSteps.js';

export interface RunRowProps {
  run: WorkflowRunRecord;
  /** What gives the run its names: the steps on the canvas and the routes of the key. */
  names: RunNames;
  selected: boolean;
  /** True when a step of the run is no longer on the canvas: nothing can be lit for it. */
  stale: boolean;
  onSelect: (run: WorkflowRunRecord | null) => void;
  onOpenRequest: (requestId: string) => void;
}

/** How many columns the table has: a row of details spans them all. */
const RUN_COLUMNS = 5;

/**
 * Steps with nothing to tell: where a run started and where it ended (its
 * status and its route say that). Every other step decided or changed
 * something, a kind this version does not have (an older run) included.
 */
const SILENT: ReadonlySet<string> = new Set<WorkflowNodeType>(['start', 'inference', 'block']);

function told(step: WorkflowTraceStep, steps: WorkflowTraceStep[], names: RunNames): string {
  const outcome = stepOutcome(step, steps, names) ?? step.output ?? '';
  return `${step.label || step.type}: ${outcome}`;
}

/** The route a run reached; a run stopped before one has none. */
function reached(result: WorkflowRunResult, names: RunNames): string {
  if (result.outcome === 'model') return runModelLabel(result, names);
  return (result.outcome === 'error' && runErrorText(result.error)) || '—';
}

const StepChips: Component<{ result: WorkflowRunResult; names: RunNames }> = (props) => (
  <span class="tag-chips">
    <For each={props.result.steps.filter((step) => !SILENT.has(step.type))}>
      {(step) => (
        <span
          class="tag-chip wf-run__step"
          classList={{
            'wf-run__step--warn': stepWarned(step, props.result.steps),
            'wf-run__step--blocked': stepBlocked(step, props.result.steps),
          }}
          title={told(step, props.result.steps, props.names)}
        >
          {told(step, props.result.steps, props.names)}
        </span>
      )}
    </For>
  </span>
);

/** Under a selected request: every step it took, and the way to its details. */
const RunDetail: Component<Pick<RunRowProps, 'run' | 'names' | 'stale' | 'onOpenRequest'>> = (
  props,
) => (
  <tr class="wf-run-detail">
    <td colSpan={RUN_COLUMNS}>
      <div class="wf-run-detail__body">
        <Show when={props.stale}>
          <p class="wf-run-detail__note" role="note">
            This request ran on an earlier version of the steps. Some of them are no longer on the
            canvas, so its path cannot be shown there. Here is what it went through.
          </p>
        </Show>
        <div class="wf-steps">
          <WorkflowStepList result={props.run.result} names={props.names} />
        </div>
        <Show when={props.run.request_id}>
          {(requestId) => (
            <button
              type="button"
              class="btn btn--outline btn--sm wf-run-detail__open"
              onClick={() => props.onOpenRequest(requestId())}
            >
              Open request
            </button>
          )}
        </Show>
      </div>
    </td>
  </tr>
);

/** One request: how it ended, when, what its steps said, its route, how long the steps took. */
const WorkflowRunRow: Component<RunRowProps> = (props) => {
  const result = () => props.run.result;
  const status = () => runStatus(result());
  const toggle = () => props.onSelect(props.selected ? null : props.run);
  return (
    <>
      <tr
        class="wf-run msg-row--clickable"
        classList={{ 'msg-row--selected': props.selected }}
        aria-expanded={props.selected}
        tabindex={0}
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          toggle();
        }}
      >
        <td class="wf-run__status">
          <span class={`status-badge status-badge--${status().tone}`}>{status().label}</span>
        </td>
        <td class="wf-run__time">{formatTime(props.run.created_at)}</td>
        <td>
          <StepChips result={result()} names={props.names} />
        </td>
        <td class="wf-run__model">
          <span class="wf-run__model-name" title={reached(result(), props.names)}>
            {reached(result(), props.names)}
          </span>
        </td>
        <td class="wf-run__duration">
          <Show when={stepsCost(result())}>{(cost) => <>{cost()} · </>}</Show>
          {formatMs(result().durationMs)}
        </td>
      </tr>
      <Show when={props.selected}>
        <RunDetail
          run={props.run}
          names={props.names}
          stale={props.stale}
          onOpenRequest={props.onOpenRequest}
        />
      </Show>
    </>
  );
};

export default WorkflowRunRow;
