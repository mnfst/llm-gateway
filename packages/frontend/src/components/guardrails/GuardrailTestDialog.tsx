import { createSignal, For, Show, type Component } from 'solid-js';
import {
  GUARDRAIL_LIMITS,
  type GuardrailCheckResult,
  type GuardrailConnection,
  type GuardrailTestResult,
} from 'manifest-shared';
import { testGuardrail } from '../../services/api/guardrails.js';
import { guardrailSampleText } from '../../services/guardrail-display.js';
import GuardrailDialog from './GuardrailDialog.jsx';

const CHECK_FAILED = 'The check could not run';

/** What a check found: the verdict, then the categories and the values behind it. */
const GuardrailTestFindings: Component<{ result: GuardrailCheckResult }> = (props) => (
  <>
    <div
      class="guardrail-test__verdict"
      classList={{ 'guardrail-test__verdict--flagged': props.result.flagged }}
    >
      {props.result.flagged ? 'Flagged' : 'Nothing found'}
    </div>
    <Show when={props.result.categories.length > 0}>
      <ul class="guardrail-chips" aria-label="Categories">
        <For each={props.result.categories}>
          {(category) => <li class="guardrail-chip">{category}</li>}
        </For>
      </ul>
    </Show>
    <Show when={props.result.entities.length > 0}>
      <ul class="guardrail-test__entities" aria-label="Values found">
        <For each={props.result.entities}>
          {(entity) => (
            <li>
              <span class="guardrail-test__entity-type">{entity.type}:</span> {entity.value}
            </li>
          )}
        </For>
      </ul>
    </Show>
  </>
);

/** The answer of one check: what was found, or why it could not run, and how long it took. */
const GuardrailTestOutcome: Component<{ outcome: GuardrailTestResult }> = (props) => (
  <div class="guardrail-test__result">
    <Show
      when={props.outcome.ok && props.outcome.result}
      fallback={
        <div class="guardrail-dialog__alert" role="alert">
          {props.outcome.error ?? CHECK_FAILED}
        </div>
      }
    >
      {(result) => (
        <div role="status">
          <GuardrailTestFindings result={result()} />
        </div>
      )}
    </Show>
    <div class="guardrail-test__duration">Took {Math.round(props.outcome.duration_ms)} ms</div>
  </div>
);

interface GuardrailTestDialogProps {
  connection: GuardrailConnection;
  onClose: () => void;
}

/** The state of a check: the text, the answer of the guardrail, or why none came. */
function createGuardrailCheck(connection: GuardrailConnection) {
  const [text, setText] = createSignal(guardrailSampleText(connection.provider));
  const [checking, setChecking] = createSignal(false);
  const [outcome, setOutcome] = createSignal<GuardrailTestResult | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);

  const run = async () => {
    if (checking() || text().trim() === '') return;
    setChecking(true);
    setOutcome(null);
    setFailure(null);
    try {
      setOutcome(await testGuardrail(connection.id, { text: text() }));
    } catch (error) {
      setFailure(error instanceof Error ? error.message : CHECK_FAILED);
    } finally {
      setChecking(false);
    }
  };

  return { text, setText, checking, outcome, failure, run };
}

/** Runs a connected guardrail on a text the user types, and shows what it answers. */
const GuardrailTestDialog: Component<GuardrailTestDialogProps> = (props) => {
  // The dialog is mounted for one connection and never switches.
  const check = createGuardrailCheck(props.connection);

  return (
    <GuardrailDialog
      titleId="guardrail-test-title"
      title={`Test ${props.connection.name}`}
      description="Type a text and check what this guardrail answers. Nothing is saved."
      onClose={props.onClose}
    >
      <label class="modal-card__field-label" for="guardrail-test-text">
        Text to check
      </label>
      <textarea
        id="guardrail-test-text"
        class="modal-card__input guardrail-dialog__textarea"
        rows={5}
        value={check.text()}
        maxlength={GUARDRAIL_LIMITS.testText}
        onInput={(event) => check.setText(event.currentTarget.value)}
      />
      <Show when={check.failure()}>
        <div class="guardrail-dialog__alert" role="alert">
          {check.failure()}
        </div>
      </Show>
      <Show when={check.outcome()}>{(answer) => <GuardrailTestOutcome outcome={answer()} />}</Show>
      <div class="modal-card__footer">
        <button type="button" class="btn btn--ghost" onClick={props.onClose}>
          Close
        </button>
        <button
          type="button"
          class="btn btn--primary"
          disabled={check.text().trim() === ''}
          aria-disabled={check.checking()}
          onClick={() => void check.run()}
        >
          {check.checking() ? <span class="spinner" /> : 'Check'}
        </button>
      </div>
    </GuardrailDialog>
  );
};

export default GuardrailTestDialog;
