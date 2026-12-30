import { For, Show, createResource, type Component } from 'solid-js';
import { A } from '@solidjs/router';
import {
  GUARDRAIL_PROVIDER_BY_ID,
  WORKFLOW_LIMITS,
  type GuardrailConnection,
  type WorkflowGuardFailureMode,
  type WorkflowGuardNode,
} from 'manifest-shared';
import { listGuardrails } from '../../services/api/guardrails.js';
import { guardrailConnectionsOfKind } from '../../services/guardrail-display.js';
import { Field, Segmented } from './WorkflowFields.js';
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

/** What a step can do with a guardrail, in a few words. */
function abilityOf(connection: GuardrailConnection): string {
  return GUARDRAIL_PROVIDER_BY_ID[connection.provider].returns === 'entities'
    ? 'finds personal data'
    : 'gives a verdict';
}

/**
 * Which guardrail a Guardrail step calls: one the account connected on the
 * Guardrails page, or the patterns built into the gateway.
 */
const WorkflowGuardrailPicker: Component<Props> = (props) => {
  // Undefined while the list loads, null when it could not be read. The account's
  // decision models come in the same list: they answer a Decision step, not this one.
  const [connections] = createResource(() =>
    listGuardrails()
      .then((list) => guardrailConnectionsOfKind(list, 'guardrail'))
      .catch(() => null),
  );
  const selected = () => props.node.guardrail?.id ?? '';

  const pick = (connection: GuardrailConnection | null) => {
    if (!connection) return props.onChange({ guardrail: null });
    const verdict = GUARDRAIL_PROVIDER_BY_ID[connection.provider].returns === 'verdict';
    props.onChange({
      guardrail: {
        id: connection.id,
        provider: connection.provider,
        timeoutMs: props.node.guardrail?.timeoutMs ?? WORKFLOW_LIMITS.aiTimeoutDefault,
        onError: props.node.guardrail?.onError ?? 'block',
      },
      label: connection.name,
      action: verdict || props.onAnswer ? 'block' : props.node.action,
    });
  };

  return (
    <>
      <Field
        label="Guardrail"
        hint="Connect Llama Guard, Presidio, Lakera Guard and others on the Guardrails page."
      >
        <div class="wf-guardrails" role="radiogroup" aria-label="Guardrail">
          <For each={connections() ?? []}>
            {(connection) => (
              <button
                type="button"
                role="radio"
                class="wf-guardrail"
                classList={{ 'wf-guardrail--on': selected() === connection.id }}
                aria-checked={selected() === connection.id}
                onClick={() => pick(connection)}
              >
                <span class="wf-guardrail__name">{connection.name}</span>
                <span class="wf-guardrail__meta">
                  {GUARDRAIL_PROVIDER_BY_ID[connection.provider].name} · {abilityOf(connection)}
                </span>
              </button>
            )}
          </For>
          <button
            type="button"
            role="radio"
            class="wf-guardrail"
            classList={{ 'wf-guardrail--on': selected() === '' }}
            aria-checked={selected() === ''}
            onClick={() => pick(null)}
          >
            <span class="wf-guardrail__name">Built-in patterns</span>
            <span class="wf-guardrail__meta">Run by the gateway itself · no call, no cost</span>
          </button>
        </div>
        <Show when={connections() === null}>
          <p class="wf-field__hint" role="alert">
            Your guardrails could not be loaded. Close this step and open it again to retry.
          </p>
        </Show>
        <Show when={connections()?.length === 0}>
          <p class="wf-field__hint">
            No guardrail connected yet. <A href="/guardrails">Connect one</A>
          </p>
        </Show>
      </Field>
      <Show when={props.node.guardrail}>
        {(ref) => (
          <Field label="If the guardrail cannot be reached">
            <Segmented
              label="If the guardrail cannot be reached"
              value={ref().onError}
              options={failureModes(props.onAnswer)}
              onChange={(onError) => props.onChange({ guardrail: { ...ref(), onError } })}
            />
          </Field>
        )}
      </Show>
    </>
  );
};

export default WorkflowGuardrailPicker;
