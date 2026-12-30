import { For, Show, createResource, type Component } from 'solid-js';
import {
  GUARDRAIL_PROVIDER_BY_ID,
  WORKFLOW_NODE_LABELS,
  isGuardrailProviderId,
  type WorkflowRunResult,
  type WorkflowTraceStep,
} from 'manifest-shared';
import { getWorkflowRunOfRequest } from '../../services/api/workflow.js';
import { decisionStepKind } from '../../services/workflow-decision-display.js';
import {
  formatMs,
  stepBlocked,
  stepHeld,
  stepOutcome,
  stepWarned,
  stepsCost,
} from '../../services/workflow-display.js';
import '../../styles/workflow-run-steps.css';

interface Props {
  requestId: string;
}

type Stage = 'before' | 'model' | 'after';

const STAGE_LABELS: Record<Stage, string> = {
  before: 'Before the model',
  model: 'Model',
  after: 'After the model',
};

function stageOf(step: WorkflowTraceStep): Stage {
  if (step.type === 'inference') return 'model';
  return step.phase === 'response' ? 'after' : 'before';
}

/** The name of a kind of step; a kind this version does not have (an older run) keeps its own. */
function kindLabel(step: WorkflowTraceStep): string {
  return (WORKFLOW_NODE_LABELS as Record<string, string | undefined>)[step.type] ?? step.type;
}

/** What kind of step it is, with the guardrail or the decision model it called. */
function kindOf(step: WorkflowTraceStep): string {
  const kind = kindLabel(step);
  const provider = step.detail.guardrail;
  if (step.type === 'decision') return decisionStepKind(step);
  if (step.type !== 'guard') return kind;
  if (isGuardrailProviderId(provider))
    return `${kind} · ${GUARDRAIL_PROVIDER_BY_ID[provider].name}`;
  return `${kind} · Built-in patterns`;
}

function outcomeOf(step: WorkflowTraceStep, steps: WorkflowTraceStep[]): string | null {
  if (step.type !== 'inference') return stepOutcome(step, steps);
  const { source, model } = step.detail;
  return source === 'routing' || typeof model !== 'string' ? "This key's routing" : model;
}

function costOf(step: WorkflowTraceStep): string | null {
  const cost = step.detail.costUsd;
  return typeof cost === 'number' && cost > 0 ? `$${cost.toFixed(5)}` : null;
}

function summaryOf(result: WorkflowRunResult): string {
  const cost = stepsCost(result);
  const count = `${result.steps.length} step${result.steps.length === 1 ? '' : 's'}`;
  const time = `${formatMs(result.durationMs)} in steps`;
  return [count, cost ? `steps ${cost}` : null, time].filter(Boolean).join(' · ');
}

interface RowProps {
  step: WorkflowTraceStep;
  /** Every step of the run, in order. */
  steps: WorkflowTraceStep[];
  index: number;
  first: boolean;
}

const StepRow: Component<RowProps> = (props) => (
  <li
    class="wf-steps__row"
    classList={{
      'wf-steps__row--blocked': stepBlocked(props.step, props.steps),
      'wf-steps__row--warn': stepWarned(props.step, props.steps),
      'wf-steps__row--review': stepHeld(props.step, props.steps),
      'wf-steps__row--stage': props.first,
    }}
    data-stage={stageOf(props.step)}
  >
    <span class="wf-steps__stage">{props.first ? STAGE_LABELS[stageOf(props.step)] : ''}</span>
    <span class="wf-steps__num">{props.index + 1}</span>
    <span class="wf-steps__name">{props.step.label || kindLabel(props.step)}</span>
    <span class="wf-steps__kind">{kindOf(props.step)}</span>
    <span class="wf-steps__outcome">{outcomeOf(props.step, props.steps) ?? ''}</span>
    <span class="wf-steps__time">
      <Show when={costOf(props.step)}>{(cost) => <>{cost()} · </>}</Show>
      {formatMs(props.step.durationMs)}
    </span>
  </li>
);

/**
 * Every step a request went through in its key's workflow, in the request's
 * details panel: what ran before the model, the model, what ran on the answer.
 * Renders nothing for a request no workflow handled.
 */
const WorkflowRunSteps: Component<Props> = (props) => {
  const [run] = createResource(
    () => props.requestId,
    (id) => getWorkflowRunOfRequest(id).catch(() => null),
  );
  return (
    // While another request loads, `run()` still holds the steps of the previous one.
    <Show when={run.loading ? null : run()}>
      {(found) => (
        <section class="wf-steps" data-testid="drawer-workflow-steps" aria-label="Workflow steps">
          <header class="wf-steps__head">
            <span class="wf-steps__title">Workflow</span>
            <span class="wf-steps__meta">{summaryOf(found().result)}</span>
          </header>
          <ol class="wf-steps__list">
            <For each={found().result.steps}>
              {(step, index) => (
                <StepRow
                  step={step}
                  steps={found().result.steps}
                  index={index()}
                  first={
                    index() === 0 || stageOf(found().result.steps[index() - 1]!) !== stageOf(step)
                  }
                />
              )}
            </For>
          </ol>
          <Show when={found().result.error}>
            {(error) => <p class="wf-steps__error">{error()}</p>}
          </Show>
        </section>
      )}
    </Show>
  );
};

export default WorkflowRunSteps;
