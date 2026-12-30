import { For, Show, type Component } from 'solid-js';
import {
  GUARDRAIL_LIMITS,
  type GuardrailConnection,
  type GuardrailProviderDef,
} from 'manifest-shared';
import {
  GUARDRAIL_API_KEY_PROBLEM,
  GUARDRAIL_NAME_PROBLEM,
  createGuardrailForm,
  guardrailKeyRequired,
  keepsStoredKey,
  type GuardrailForm,
  type GuardrailFormTarget,
} from '../../services/guardrail-form.js';
import { guardrailFieldSuggestions } from '../../services/decision-display.js';
import { guardrailNoun } from '../../services/guardrail-display.js';
import GuardrailDialog from './GuardrailDialog.jsx';
import GuardrailFormField from './GuardrailFormField.jsx';

interface GuardrailFormDialogProps {
  def: GuardrailProviderDef;
  /** The connection being edited. None: a new one is connected. */
  connection?: GuardrailConnection;
  onClose: () => void;
  onSaved: (saved: GuardrailConnection) => void;
}

/** The name, one field per setting of the provider, and its API key when it takes one. */
const GuardrailFormFields: Component<{ target: GuardrailFormTarget; form: GuardrailForm }> = (
  props,
) => (
  <>
    <GuardrailFormField
      id="guardrail-name"
      label="Name"
      kind="text"
      value={props.form.name()}
      maxLength={GUARDRAIL_LIMITS.name}
      help={`The name this ${guardrailNoun(props.target.def.id)} has in the steps of a workflow.`}
      error={props.form.problemOf(GUARDRAIL_NAME_PROBLEM)}
      onInput={props.form.setName}
    />
    <For each={props.target.def.fields}>
      {(field) => (
        <GuardrailFormField
          id={`guardrail-field-${field.key}`}
          label={field.label}
          kind={field.kind}
          value={props.form.settings[field.key] ?? ''}
          maxLength={GUARDRAIL_LIMITS.setting}
          optional={!field.required}
          placeholder={field.placeholder}
          help={field.help}
          suggestions={guardrailFieldSuggestions(field)}
          error={props.form.problemOf(field.key)}
          onInput={(value) => props.form.setSetting(field.key, value)}
        />
      )}
    </For>
    <Show when={props.target.def.apiKey !== 'none'}>
      <GuardrailFormField
        id="guardrail-api-key"
        label={props.target.def.apiKeyLabel}
        kind="password"
        value={props.form.apiKey()}
        maxLength={GUARDRAIL_LIMITS.setting}
        optional={!guardrailKeyRequired(props.target) && !keepsStoredKey(props.target)}
        help={keepsStoredKey(props.target) ? 'Leave empty to keep the current key' : undefined}
        error={props.form.problemOf(GUARDRAIL_API_KEY_PROBLEM)}
        onInput={props.form.setApiKey}
      />
    </Show>
  </>
);

/** Connects a service, or edits a connection: its name, its settings and its API key. */
const GuardrailFormDialog: Component<GuardrailFormDialogProps> = (props) => {
  // The dialog is mounted for one provider or one connection and never switches.
  const target: GuardrailFormTarget = { def: props.def, connection: props.connection };
  const form = createGuardrailForm(target, (saved) => props.onSaved(saved));
  const submitLabel = () => (target.connection ? 'Save' : 'Connect');

  return (
    <GuardrailDialog
      titleId="guardrail-form-title"
      title={target.connection ? `Edit ${target.connection.name}` : `Connect ${target.def.name}`}
      description={target.def.tagline}
      onClose={props.onClose}
    >
      <form
        novalidate
        onSubmit={(event) => {
          event.preventDefault();
          void form.save();
        }}
      >
        <GuardrailFormFields target={target} form={form} />
        <Show when={form.serverError()}>
          <div class="guardrail-dialog__alert" role="alert">
            {form.serverError()}
          </div>
        </Show>
        <div class="modal-card__footer">
          <button type="button" class="btn btn--ghost" onClick={props.onClose}>
            Cancel
          </button>
          {/* Not `disabled`: a focused button that turns disabled drops the focus to the page. */}
          <button type="submit" class="btn btn--primary" aria-disabled={form.saving()}>
            {form.saving() ? <span class="spinner" /> : submitLabel()}
          </button>
        </div>
      </form>
    </GuardrailDialog>
  );
};

export default GuardrailFormDialog;
