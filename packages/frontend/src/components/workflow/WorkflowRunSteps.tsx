import { For, Show, createResource, type Component } from 'solid-js';
import {
  GUARDRAIL_PROVIDER_BY_ID,
  isGuardrailProviderId,
  type WorkflowRunResult,
  type WorkflowTraceStep,
} from 'manifest-shared';
import { listHeaderTiers } from '../../services/api/header-tiers.js';
import { getWorkflow, getWorkflowRunOfRequest } from '../../services/api/workflow.js';
import { decisionStepKind } from '../../services/workflow-decision-display.js';
import {
  NODE_KIND_LABELS,
  stepBlocked,
  stepHeld,
  stepOutcome,
  stepWarned,
} from '../../services/workflow-display.js';
import {
  formatMs,
  plural,
  reviewNote,
  runErrorText,
  stepsCost,
} from '../../services/workflow-run-display.js';
import { keyRoutes } from '../../services/workflow-route-view.js';
import { NO_RUN_NAMES, runStepRoute, type RunNames } from '../../services/workflow-run-names.js';
import '../../styles/workflow-run-steps.css';

interface Props {
  requestId: string;
  /** The key of the request: its steps and its routes give the branches and routes their names. */
  agentName?: string | null;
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
  return (NODE_KIND_LABELS as Record<string, string | undefined>)[step.type] ?? step.type;
}

/** What kind of step it is, with the guardrail or the decision model it called. */
function kindOf(step: WorkflowTraceStep): string {
  const kind = kindLabel(step);
  const provider = step.detail.guardrail;
  if (step.type === 'decision') return decisionStepKind(step);
  if (step.type !== 'guard') return kind;
  return isGuardrailProviderId(provider)
    ? `${kind} · ${GUARDRAIL_PROVIDER_BY_ID[provider].name}`
    : kind;
}

/** What a step did: the branch an If step took, the route a Model step used, a verdict. */
function outcomeOf(
  step: WorkflowTraceStep,
  steps: WorkflowTraceStep[],
  names: RunNames,
): string | null {
  if (step.type !== 'inference') return stepOutcome(step, steps, names);
  return runStepRoute(step, names);
}

function costOf(step: WorkflowTraceStep): string | null {
  const cost = step.detail.costUsd;
  return typeof cost === 'number' && cost > 0 ? `$${cost.toFixed(5)}` : null;
}

/** "4 steps · steps $0.00012 · 420 ms in steps". */
export function stepsSummary(result: WorkflowRunResult): string {
  const cost = stepsCost(result);
  const time = `${formatMs(result.durationMs)} in steps`;
  return [plural(result.steps.length, 'step'), cost ? `steps ${cost}` : null, time]
    .filter(Boolean)
    .join(' · ');
}

interface RowProps {
  step: WorkflowTraceStep;
  /** Every step of the run, in order. */
  steps: WorkflowTraceStep[];
  names: RunNames;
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
    <span class="wf-steps__outcome">{outcomeOf(props.step, props.steps, props.names) ?? ''}</span>
    <span class="wf-steps__time">
      <Show when={costOf(props.step)}>{(cost) => <>{cost()} · </>}</Show>
      {formatMs(props.step.durationMs)}
    </span>
  </li>
);

/**
 * The steps of one run, in order: what ran before the model, the model, what
 * ran on the answer. Under them, why the run failed or what became of an
 * answer held for a person, in plain words.
 */
export const WorkflowStepList: Component<{ result: WorkflowRunResult; names?: RunNames }> = (
  props,
) => (
  <>
    <ol class="wf-steps__list">
      <For each={props.result.steps}>
        {(step, index) => (
          <StepRow
            step={step}
            steps={props.result.steps}
            names={props.names ?? NO_RUN_NAMES}
            index={index()}
            first={index() === 0 || stageOf(props.result.steps[index() - 1]!) !== stageOf(step)}
          />
        )}
      </For>
    </ol>
    <Show when={runErrorText(props.result.error)}>
      {(error) => <p class="wf-steps__error">{error()}</p>}
    </Show>
    <Show when={reviewNote(props.result)}>{(note) => <p class="wf-steps__note">{note()}</p>}</Show>
  </>
);

/**
 * The steps and the routes of a key, as they are now. A run that cannot be
 * given names (another key, a read that failed) shows the ids it kept.
 */
async function namesOfKey(agentName: string): Promise<RunNames> {
  const [state, tiers] = await Promise.all([
    getWorkflow(agentName).catch(() => null),
    listHeaderTiers(agentName).catch(() => []),
  ]);
  return { definition: state?.definition ?? null, routes: keyRoutes([], tiers) };
}

/**
 * Every step a request went through in its key's workflow, in the request's
 * details panel. Renders nothing for a request no workflow handled.
 */
const WorkflowRunSteps: Component<Props> = (props) => {
  const [run] = createResource(
    () => props.requestId,
    (id) => getWorkflowRunOfRequest(id).catch(() => null),
  );
  // Read only for a request that has steps to show.
  const [names] = createResource(
    () => (run.loading || !run() ? false : props.agentName || false),
    namesOfKey,
  );
  return (
    // While another request loads, `run()` still holds the steps of the previous one.
    <Show when={run.loading ? null : run()}>
      {(found) => (
        <section class="wf-steps" data-testid="drawer-workflow-steps" aria-label="Workflow steps">
          <header class="wf-steps__head">
            <span class="wf-steps__title">Workflow</span>
            <span class="wf-steps__meta">{stepsSummary(found().result)}</span>
          </header>
          <WorkflowStepList result={found().result} names={names.latest ?? NO_RUN_NAMES} />
        </section>
      )}
    </Show>
  );
};

export default WorkflowRunSteps;
