import { createSignal, Show, type Component } from 'solid-js';
import {
  GUARDRAIL_LIMITS,
  isDecisionProvider,
  type GuardrailConnection,
  type GuardrailTestResult,
} from 'manifest-shared';
import { testGuardrail } from '../../services/api/guardrails.js';
import { DECISION_TEST_QUESTION } from '../../services/decision-display.js';
import { guardrailSampleText } from '../../services/guardrail-display.js';
import GuardrailDialog from './GuardrailDialog.jsx';
import GuardrailTestOutcome, { CHECK_FAILED } from './GuardrailTestOutcome.jsx';

interface GuardrailTestDialogProps {
  connection: GuardrailConnection;
  onClose: () => void;
}

/** The state of a check: the text, the question a decision model is asked, and what came back. */
function createGuardrailCheck(connection: GuardrailConnection) {
  const decision = isDecisionProvider(connection.provider);
  const [text, setText] = createSignal(guardrailSampleText(connection.provider));
  const [question, setQuestion] = createSignal(DECISION_TEST_QUESTION);
  const [checking, setChecking] = createSignal(false);
  const [outcome, setOutcome] = createSignal<GuardrailTestResult | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);

  /** A guardrail has no question. An emptied one is left to the server, which has its own. */
  const input = () => {
    const asked = question().trim();
    return decision && asked ? { text: text(), question: asked } : { text: text() };
  };

  const run = async () => {
    if (checking() || text().trim() === '') return;
    setChecking(true);
    setOutcome(null);
    setFailure(null);
    try {
      setOutcome(await testGuardrail(connection.id, input()));
    } catch (error) {
      setFailure(error instanceof Error ? error.message : CHECK_FAILED);
    } finally {
      setChecking(false);
    }
  };

  return { decision, text, setText, question, setQuestion, checking, outcome, failure, run };
}

type GuardrailCheck = ReturnType<typeof createGuardrailCheck>;

/** The yes/no question a decision model is asked, then the text it is about. */
const GuardrailTestFields: Component<{ check: GuardrailCheck }> = (props) => (
  <>
    <Show when={props.check.decision}>
      <div class="guardrail-dialog__field">
        <label class="modal-card__field-label" for="guardrail-test-question">
          Question
        </label>
        <input
          id="guardrail-test-question"
          class="modal-card__input"
          type="text"
          value={props.check.question()}
          maxlength={GUARDRAIL_LIMITS.testQuestion}
          autocomplete="off"
          aria-describedby="guardrail-test-question-help"
          onInput={(event) => props.check.setQuestion(event.currentTarget.value)}
        />
        <p class="guardrail-dialog__help" id="guardrail-test-question-help">
          A question the model can answer with yes or no.
        </p>
      </div>
    </Show>
    <div class="guardrail-dialog__field">
      <label class="modal-card__field-label" for="guardrail-test-text">
        {props.check.decision ? 'Text the question is about' : 'Text to check'}
      </label>
      <textarea
        id="guardrail-test-text"
        class="modal-card__input guardrail-dialog__textarea"
        rows={5}
        value={props.check.text()}
        maxlength={GUARDRAIL_LIMITS.testText}
        onInput={(event) => props.check.setText(event.currentTarget.value)}
      />
    </div>
  </>
);

/**
 * Runs a connected guardrail on a text the user types, or asks a connected
 * decision model one yes/no question about it, and shows what it answers.
 */
const GuardrailTestDialog: Component<GuardrailTestDialogProps> = (props) => {
  // The dialog is mounted for one connection and never switches.
  const check = createGuardrailCheck(props.connection);

  return (
    <GuardrailDialog
      titleId="guardrail-test-title"
      title={`Test ${props.connection.name}`}
      description={
        check.decision
          ? 'Ask a question about a text and check what this decision model answers. Nothing is saved.'
          : 'Type a text and check what this guardrail answers. Nothing is saved.'
      }
      onClose={props.onClose}
    >
      <GuardrailTestFields check={check} />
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
          {check.checking() ? <span class="spinner" /> : check.decision ? 'Ask' : 'Check'}
        </button>
      </div>
    </GuardrailDialog>
  );
};

export default GuardrailTestDialog;
