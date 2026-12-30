import { Match, Show, Switch, type Component } from 'solid-js';
import type { GuardrailFieldKind } from 'manifest-shared';
import type { FieldSuggestion } from '../../services/decision-display.js';
import HeaderComboBox from '../HeaderComboBox.jsx';
import '../../styles/routing-header-tiers.css';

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
  /** Known values, offered as suggestions. Any other value can be typed. */
  suggestions?: FieldSuggestion[];
  error?: string;
  onInput: (value: string) => void;
}

type ControlProps = GuardrailFormFieldProps & { describedBy?: string };

/** A one-line input: the API key, or a setting with no known values. */
const TextInput: Component<ControlProps> = (props) => (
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
);

/**
 * The input of a field: a textarea for a long text, the combobox of the app
 * for a field with known values (any other value can still be typed), a
 * one-line input otherwise.
 */
const FieldControl: Component<ControlProps> = (props) => (
  <Switch fallback={<TextInput {...props} />}>
    <Match when={props.kind === 'textarea'}>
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
    </Match>
    <Match when={props.suggestions?.length}>
      <HeaderComboBox
        id={props.id}
        value={props.value}
        suggestions={props.suggestions!}
        placeholder={props.placeholder}
        invalid={!!props.error}
        onInput={props.onInput}
      />
    </Match>
  </Switch>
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
