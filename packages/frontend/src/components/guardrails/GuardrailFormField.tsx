import { Show, type Component } from 'solid-js';
import type { GuardrailFieldKind } from 'manifest-shared';

interface GuardrailFormFieldProps {
  id: string;
  label: string;
  /** `password` is the API key: never shown, never filled in by the browser. */
  kind: GuardrailFieldKind | 'password';
  value: string;
  maxLength: number;
  optional?: boolean;
  placeholder?: string;
  help?: string;
  error?: string;
  onInput: (value: string) => void;
}

/** The input of a field: a textarea for a long text, a one-line input otherwise. */
const FieldControl: Component<GuardrailFormFieldProps & { describedBy?: string }> = (props) => (
  <Show
    when={props.kind === 'textarea'}
    fallback={
      <input
        id={props.id}
        class="modal-card__input"
        classList={{ 'modal-card__input--error': !!props.error }}
        type={props.kind}
        value={props.value}
        placeholder={props.placeholder}
        maxlength={props.maxLength}
        autocomplete={props.kind === 'password' ? 'new-password' : 'off'}
        spellcheck={false}
        aria-invalid={props.error ? 'true' : undefined}
        aria-describedby={props.describedBy}
        onInput={(event) => props.onInput(event.currentTarget.value)}
      />
    }
  >
    <textarea
      id={props.id}
      class="modal-card__input guardrail-dialog__textarea"
      classList={{ 'modal-card__input--error': !!props.error }}
      rows={5}
      value={props.value}
      placeholder={props.placeholder}
      maxlength={props.maxLength}
      aria-invalid={props.error ? 'true' : undefined}
      aria-describedby={props.describedBy}
      onInput={(event) => props.onInput(event.currentTarget.value)}
    />
  </Show>
);

/** One labelled field of the connection form, with its problem and its help under it. */
const GuardrailFormField: Component<GuardrailFormFieldProps> = (props) => {
  const helpId = () => (props.help ? `${props.id}-help` : undefined);
  const errorId = () => (props.error ? `${props.id}-error` : undefined);
  const describedBy = () => [errorId(), helpId()].filter(Boolean).join(' ') || undefined;

  return (
    <div class="guardrail-dialog__field">
      <label class="modal-card__field-label" for={props.id}>
        {props.label}
        <Show when={props.optional}>
          <span class="guardrail-dialog__optional"> (optional)</span>
        </Show>
      </label>
      <FieldControl {...props} describedBy={describedBy()} />
      <Show when={props.error}>
        <div class="guardrail-dialog__error" id={errorId()} role="alert">
          {props.error}
        </div>
      </Show>
      <Show when={props.help}>
        <p class="guardrail-dialog__help" id={helpId()}>
          {props.help}
        </p>
      </Show>
    </div>
  );
};

export default GuardrailFormField;
