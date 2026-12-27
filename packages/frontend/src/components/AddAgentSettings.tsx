import type { Component, JSX } from 'solid-js';

/** One labelled on/off switch row of the New key dialog's Settings card. */
const SwitchRow: Component<{
  label: string;
  hint: JSX.Element;
  on: boolean;
  disabled: boolean;
  onToggle: () => void;
}> = (props) => (
  <div class="model-params__row">
    <div class="model-params__row-text">
      <div class="model-params__label-title">
        <span>{props.label}</span>
      </div>
      <div class="model-params__label-hint">{props.hint}</div>
    </div>
    <div class="model-params__row-control">
      <button
        type="button"
        role="switch"
        aria-checked={props.on}
        aria-label={props.label}
        class="settings-switch"
        classList={{ 'settings-switch--on': props.on }}
        disabled={props.disabled}
        onClick={() => props.onToggle()}
      >
        <span class="settings-switch__track">
          <span class="settings-switch__thumb" />
        </span>
      </button>
    </div>
  </div>
);

/**
 * The New key dialog's Settings card: Autofix and request logs, both chosen
 * before the key exists. `selfHosted` is undefined until it is known.
 */
const AddAgentSettings: Component<{
  autofix: boolean;
  recording: boolean;
  disabled: boolean;
  selfHosted: boolean | undefined;
  onAutofixChange: (on: boolean) => void;
  onRecordingChange: (on: boolean) => void;
}> = (props) => (
  <div class="add-agent-toggles">
    <div class="model-params__group">
      <div class="modal-card__field-label add-agent-toggles__header">Settings</div>
      <div class="model-params__group-card">
        <SwitchRow
          label="Autofix"
          hint="Repair eligible failing requests before falling back."
          on={props.autofix}
          disabled={props.disabled}
          onToggle={() => props.onAutofixChange(!props.autofix)}
        />
        <div class="model-params__separator" />
        <SwitchRow
          label="Enable logs"
          hint={
            <>
              See exactly what your agent sends on every attempt, and debug it faster.{' '}
              {props.selfHosted !== undefined &&
                (props.selfHosted
                  ? 'Logs stay in your own database.'
                  : 'Logs are stored in your Manifest workspace.')}
            </>
          }
          on={props.recording}
          disabled={props.disabled}
          onToggle={() => props.onRecordingChange(!props.recording)}
        />
      </div>
    </div>
  </div>
);

export default AddAgentSettings;
