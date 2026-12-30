import { For, Show, createEffect, createResource, on, type Component } from 'solid-js';
import { A } from '@solidjs/router';
import {
  GUARDRAIL_PROVIDER_BY_ID,
  WORKFLOW_LIMITS,
  type GuardrailConnection,
  type WorkflowGuardAction,
  type WorkflowGuardFailureMode,
  type WorkflowGuardNode,
  type WorkflowGuardrailRef,
} from 'manifest-shared';
import { listGuardrails } from '../../services/api/guardrails.js';
import { guardrailConnectionsOfKind } from '../../services/guardrail-display.js';
import { connectionGone } from '../../services/workflow-connections.js';
import { isDefaultGuardLabel } from '../../services/workflow-graph.js';
import { Field, Segmented, radioKeyDown, radioTabIndex } from './WorkflowFields.js';
import WorkflowTimeLimit from './WorkflowTimeLimit.js';
import '../../styles/workflow-guardrail.css';

interface Props {
  node: WorkflowGuardNode;
  /** True when the step sits after the model: it reads the answer and can only stop it. */
  onAnswer: boolean;
  onChange: (patch: Partial<WorkflowGuardNode>) => void;
}

/** What to do when the guardrail does not answer; after the model it is the answer that waits. */
function failureModes(onAnswer: boolean): { value: WorkflowGuardFailureMode; label: string }[] {
  return [
    { value: 'block', label: onAnswer ? 'Hold the answer back' : 'Stop the request' },
    { value: 'continue', label: 'Go on without it' },
  ];
}

/** What each choice means for the caller. */
function failureHint(mode: WorkflowGuardFailureMode, onAnswer: boolean): string {
  if (mode === 'block') {
    return onAnswer
      ? 'The caller gets a message saying the answer could not be checked. No unchecked answer goes out.'
      : 'The caller gets a message saying the request could not be checked. No model is called.';
  }
  const what = onAnswer ? 'The answer goes out' : 'The request goes on';
  return `${what} unchecked when the guardrail is down, slow or busy. A text the guardrail cannot read is still stopped.`;
}

/** What a step can do with a guardrail, in a few words. */
function abilityOf(connection: GuardrailConnection): string {
  return GUARDRAIL_PROVIDER_BY_ID[connection.provider].returns === 'entities'
    ? 'finds personal data'
    : 'flags a text or lets it pass';
}

function verdictOnly(connection: GuardrailConnection): boolean {
  return GUARDRAIL_PROVIDER_BY_ID[connection.provider].returns === 'verdict';
}

interface ListProps {
  /** Undefined while the list loads, null when it could not be read. */
  connections: GuardrailConnection[] | null | undefined;
  selected: string;
  onPick: (connection: GuardrailConnection) => void;
}

/** The guardrails of the account: one is picked, as in a group of radio buttons. */
const GuardrailList: Component<ListProps> = (props) => (
  <Field
    label="Guardrail"
    hint="Connect Llama Guard, Presidio, Lakera Guard and others on the Guardrails page."
  >
    <Show when={connectionGone(props.selected, props.connections)}>
      <p class="wf-field__hint wf-field__hint--warn" role="alert">
        The guardrail of this step is no longer connected. Choose another one.
      </p>
    </Show>
    <div class="wf-guardrails" role="radiogroup" aria-label="Guardrail">
      <For each={props.connections ?? []}>
        {(connection, index) => (
          <button
            type="button"
            role="radio"
            class="wf-guardrail"
            classList={{ 'wf-guardrail--on': props.selected === connection.id }}
            aria-checked={props.selected === connection.id}
            tabindex={radioTabIndex(
              props.selected === connection.id,
              index(),
              props.connections!.some((candidate) => candidate.id === props.selected),
            )}
            onClick={() => props.onPick(connection)}
            onKeyDown={radioKeyDown}
          >
            <span class="wf-guardrail__name">{connection.name}</span>
            <span class="wf-guardrail__meta">
              {GUARDRAIL_PROVIDER_BY_ID[connection.provider].name} · {abilityOf(connection)}
            </span>
          </button>
        )}
      </For>
    </div>
    <Show when={props.connections === null}>
      <p class="wf-field__hint" role="alert">
        Your guardrails could not be loaded. Close this step and open it again to retry.
      </p>
    </Show>
    <Show when={props.connections?.length === 0}>
      <p class="wf-field__hint">
        No guardrail connected yet. This step cannot run without one.{' '}
        <A href="/guardrails">Connect a guardrail</A>
      </p>
    </Show>
  </Field>
);

interface FailureProps {
  guardrail: WorkflowGuardrailRef;
  onAnswer: boolean;
  onChange: (guardrail: WorkflowGuardrailRef) => void;
}

/** How long the step waits for its guardrail, and what it does without an answer. */
const GuardrailFailure: Component<FailureProps> = (props) => (
  <>
    <WorkflowTimeLimit
      id="wf-guard-timeout"
      valueMs={props.guardrail.timeoutMs}
      minMs={WORKFLOW_LIMITS.serviceTimeoutMin}
      maxMs={WORKFLOW_LIMITS.serviceTimeoutMax}
      hint="Past it, the step does what is chosen below."
      onChange={(timeoutMs) => props.onChange({ ...props.guardrail, timeoutMs })}
    />
    <Field
      label="If the guardrail fails or takes too long"
      hint={failureHint(props.guardrail.onError, props.onAnswer)}
    >
      <Segmented
        label="If the guardrail fails or takes too long"
        value={props.guardrail.onError}
        options={failureModes(props.onAnswer)}
        onChange={(onError) => props.onChange({ ...props.guardrail, onError })}
      />
    </Field>
  </>
);

/**
 * The action a step takes with a guardrail. One that can only block takes the
 * action of the step away; the step gets it back once its guardrail can mask again.
 */
function createActionMemory(props: Props) {
  // The action the step had before a guardrail that can only block took it away.
  let wanted: WorkflowGuardAction | null = null;
  // Another step has no say in it. Any change to the step runs this: only a new id counts.
  createEffect(
    on(
      () => props.node.id,
      (id, before) => {
        if (id !== before) wanted = null;
      },
    ),
  );
  return (connection: GuardrailConnection): WorkflowGuardAction => {
    if (props.onAnswer) return 'block';
    if (verdictOnly(connection)) {
      if (props.node.action !== 'block') wanted = props.node.action;
      return 'block';
    }
    const action = wanted ?? props.node.action;
    wanted = null;
    return action;
  };
}

/** Which guardrail a Guardrail step calls: one the account connected on the Guardrails page. */
const WorkflowGuardrailPicker: Component<Props> = (props) => {
  // Undefined while the list loads, null when it could not be read. The account's
  // decision models come in the same list: they answer a Decision step, not this one.
  const [connections] = createResource(() =>
    listGuardrails()
      .then((list) => guardrailConnectionsOfKind(list, 'guardrail'))
      .catch(() => null),
  );
  const current = () => connections()?.find((c) => c.id === props.node.guardrail?.id);
  const actionWith = createActionMemory(props);
  const pick = (connection: GuardrailConnection) => {
    // A name the step was given, or took from its guardrail, follows the guardrail. A chosen one stays.
    const named = !isDefaultGuardLabel(props.node.label) && props.node.label !== current()?.name;
    props.onChange({
      guardrail: {
        id: connection.id,
        provider: connection.provider,
        timeoutMs: props.node.guardrail?.timeoutMs ?? WORKFLOW_LIMITS.serviceTimeoutDefault,
        onError: props.node.guardrail?.onError ?? 'block',
      },
      ...(named ? {} : { label: connection.name }),
      action: actionWith(connection),
    });
  };

  return (
    <>
      <GuardrailList
        connections={connections()}
        selected={props.node.guardrail?.id ?? ''}
        onPick={pick}
      />
      <Show when={props.node.guardrail}>
        {(ref) => (
          <GuardrailFailure
            guardrail={ref()}
            onAnswer={props.onAnswer}
            onChange={(guardrail) => props.onChange({ guardrail })}
          />
        )}
      </Show>
    </>
  );
};

export default WorkflowGuardrailPicker;
