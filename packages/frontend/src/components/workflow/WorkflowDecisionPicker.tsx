import {
  For,
  Show,
  createEffect,
  createResource,
  createSignal,
  on,
  type Component,
} from 'solid-js';
import { A } from '@solidjs/router';
import {
  GUARDRAIL_PROVIDER_BY_ID,
  WORKFLOW_DECISION_LIMITS,
  type GuardrailConnection,
  type WorkflowDecisionNode,
  type WorkflowDecisionRef,
} from 'manifest-shared';
import { listGuardrails } from '../../services/api/guardrails.js';
import { guardrailFieldSuggestions } from '../../services/decision-display.js';
import { guardrailConnectionsOfKind } from '../../services/guardrail-display.js';
import { connectionGone } from '../../services/workflow-connections.js';
import { decisionModelOverride } from '../../services/workflow-decision.js';
import { timeoutHint } from '../../services/workflow-decision-display.js';
import HeaderComboBox from '../HeaderComboBox.jsx';
import { Field, radioKeyDown, radioTabIndex } from './WorkflowFields.js';
import WorkflowTimeLimit from './WorkflowTimeLimit.js';
import '../../styles/routing-header-tiers.css';
import '../../styles/workflow-guardrail.css';

interface Props {
  node: WorkflowDecisionNode;
  onChange: (patch: Partial<WorkflowDecisionNode>) => void;
}

/** The model a connection asks unless a step names another one. */
function ownModel(connection: GuardrailConnection | undefined): string {
  return connection?.settings.model ?? '';
}

interface ModelProps {
  decision: WorkflowDecisionRef;
  connection: GuardrailConnection | undefined;
  onChange: (decision: WorkflowDecisionRef) => void;
}

/**
 * The model the step asks: the connection's own unless another id is typed.
 * A service that serves several models suggests the ones it is known for.
 */
const DecisionModel: Component<ModelProps> = (props) => {
  const own = () => ownModel(props.connection);
  const [text, setText] = createSignal('');
  // Filled in again when another connection is picked, and once the list has loaded.
  createEffect(on([() => props.decision.id, own], () => setText(props.decision.model ?? own())));
  const suggestions = () => {
    const fields = GUARDRAIL_PROVIDER_BY_ID[props.decision.provider].fields;
    const field = fields.find((candidate) => candidate.key === 'model');
    return field ? guardrailFieldSuggestions(field) : [];
  };
  const type = (value: string) => {
    setText(value.slice(0, WORKFLOW_DECISION_LIMITS.model));
    props.onChange({ ...props.decision, model: decisionModelOverride(value, own()) });
  };
  return (
    <Field
      label="Model"
      for="wf-decision-model"
      hint={
        own()
          ? `Leave it empty to ask the model of the connection (${own()}).`
          : 'Leave it empty to ask the model of the connection.'
      }
    >
      <HeaderComboBox
        id="wf-decision-model"
        value={text()}
        suggestions={suggestions()}
        placeholder={own() || 'Model id'}
        freeFormHint={`Ask "${text().trim()}"`}
        onInput={type}
      />
    </Field>
  );
};

interface ListProps {
  /** Undefined while the list loads, null when it could not be read. */
  connections: GuardrailConnection[] | null | undefined;
  selected: string;
  onPick: (connection: GuardrailConnection) => void;
}

/** The decision models of the account: one is picked, as in a group of radio buttons. */
const DecisionConnections: Component<ListProps> = (props) => (
  <Field
    label="Decision model"
    hint="Connect Jev, GPT-6 Luna, Gemini Decision and others on the Decision models page."
  >
    <Show when={connectionGone(props.selected, props.connections)}>
      <p class="wf-field__hint wf-field__hint--warn" role="alert">
        The decision model of this step is no longer connected. Choose another one.
      </p>
    </Show>
    <div class="wf-guardrails" role="radiogroup" aria-label="Decision model">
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
              {[GUARDRAIL_PROVIDER_BY_ID[connection.provider].name, ownModel(connection)]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </button>
        )}
      </For>
    </div>
    <Show when={props.connections === null}>
      <p class="wf-field__hint" role="alert">
        Your decision models could not be loaded. Close this step and open it again to retry.
      </p>
    </Show>
    <Show when={props.connections?.length === 0}>
      <p class="wf-field__hint">
        No decision model connected yet. <A href="/decision-models">Connect one</A>
      </p>
    </Show>
  </Field>
);

/**
 * Which decision model a Decision step asks: one the account connected on the
 * Decision models page, the model it asks there, and how long it waits.
 */
const WorkflowDecisionPicker: Component<Props> = (props) => {
  const [connections] = createResource(() =>
    listGuardrails()
      .then((list) => guardrailConnectionsOfKind(list, 'decision'))
      .catch(() => null),
  );
  const current = () => connections()?.find((c) => c.id === props.node.decision?.id);
  const pick = (connection: GuardrailConnection) =>
    props.onChange({
      decision: {
        id: connection.id,
        provider: connection.provider,
        // The model of another service means nothing here: back to the connection's own.
        model: null,
        timeoutMs: props.node.decision?.timeoutMs ?? WORKFLOW_DECISION_LIMITS.timeoutDefault,
      },
    });
  const change = (decision: WorkflowDecisionRef) => props.onChange({ decision });

  return (
    <>
      <DecisionConnections
        connections={connections()}
        selected={props.node.decision?.id ?? ''}
        onPick={pick}
      />
      <Show when={props.node.decision}>
        {(decision) => (
          <>
            <DecisionModel decision={decision()} connection={current()} onChange={change} />
            <WorkflowTimeLimit
              id="wf-decision-timeout"
              valueMs={decision().timeoutMs}
              minMs={WORKFLOW_DECISION_LIMITS.timeoutMin}
              maxMs={WORKFLOW_DECISION_LIMITS.timeoutMax}
              hint={timeoutHint(props.node.place)}
              onChange={(timeoutMs) => change({ ...decision(), timeoutMs })}
            />
          </>
        )}
      </Show>
    </>
  );
};

export default WorkflowDecisionPicker;
