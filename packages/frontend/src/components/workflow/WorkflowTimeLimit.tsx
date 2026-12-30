import { Show, createSignal, type Component } from 'solid-js';
import { clampTimeout } from '../../services/workflow-decision.js';
import { Field } from './WorkflowFields.js';

interface Props {
  id: string;
  /** The limit of the step, in milliseconds. */
  valueMs: number;
  minMs: number;
  maxMs: number;
  /** What happens when no answer comes in time. */
  hint: string;
  onChange: (timeoutMs: number) => void;
}

/** 8000 → "8", 500 → "0.5": a time limit as it is typed, in seconds. */
export function toSeconds(ms: number): string {
  return String(Math.round(ms / 100) / 10);
}

/**
 * How long a step waits for its guardrail or its decision model, in seconds.
 * A value outside what a step accepts is brought back inside, and the field
 * says so: nothing is corrected without a word.
 */
const WorkflowTimeLimit: Component<Props> = (props) => {
  const [corrected, setCorrected] = createSignal<string | null>(null);
  const range = () => `${toSeconds(props.minMs)} to ${toSeconds(props.maxMs)} seconds`;
  const commit = (input: HTMLInputElement) => {
    const typed = Number(input.value) * 1000;
    const kept = clampTimeout(typed, props.minMs, props.maxMs);
    if (kept === null) {
      input.value = toSeconds(props.valueMs);
      setCorrected(`Enter a number of seconds, from ${range()}.`);
      return;
    }
    input.value = toSeconds(kept);
    const edge = kept === props.maxMs ? 'longest' : 'shortest';
    setCorrected(
      kept === Math.round(typed)
        ? null
        : `Set to ${toSeconds(kept)} seconds, the ${edge} a step can wait.`,
    );
    props.onChange(kept);
  };
  return (
    <Field label="Wait at most (seconds)" for={props.id} hint={`${props.hint} From ${range()}.`}>
      <input
        id={props.id}
        class="modal-card__input wf-input"
        type="number"
        inputmode="decimal"
        min={toSeconds(props.minMs)}
        max={toSeconds(props.maxMs)}
        step="0.1"
        aria-describedby={corrected() ? `${props.id}-note` : undefined}
        value={toSeconds(props.valueMs)}
        onChange={(event) => commit(event.currentTarget)}
      />
      <Show when={corrected()}>
        {(note) => (
          <p id={`${props.id}-note`} class="wf-field__hint wf-field__hint--warn" role="status">
            {note()}
          </p>
        )}
      </Show>
    </Field>
  );
};

export default WorkflowTimeLimit;
