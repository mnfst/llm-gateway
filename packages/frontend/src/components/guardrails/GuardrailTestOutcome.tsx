import { For, Match, Show, Switch, type Component } from 'solid-js';
import type { DecisionAnswer, GuardrailCheckResult, GuardrailTestResult } from 'manifest-shared';
import { decisionAnswerText, decisionYesPercent } from '../../services/decision-display.js';
import '../../styles/tags.css';

export const CHECK_FAILED = 'The check could not run';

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
      <ul class="tag-chips" aria-label="Categories">
        <For each={props.result.categories}>
          {(category) => <li class="tag-chip">{category}</li>}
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

/** What a decision model answered: the probability of yes, with its share drawn under it. */
const DecisionTestAnswer: Component<{ answer: DecisionAnswer }> = (props) => (
  <>
    <div class="guardrail-test__verdict">{decisionAnswerText(props.answer)}</div>
    <Show when={decisionYesPercent(props.answer) !== null}>
      <div class="guardrail-test__share" aria-hidden="true">
        <span style={{ width: `${decisionYesPercent(props.answer)}%` }} />
      </div>
    </Show>
  </>
);

/** The answer of one check: what came back, or why none did, and how long it took. */
const GuardrailTestOutcome: Component<{ outcome: GuardrailTestResult }> = (props) => (
  <div class="guardrail-test__result">
    <Switch
      fallback={
        <div class="guardrail-dialog__alert" role="alert">
          {props.outcome.error ?? CHECK_FAILED}
        </div>
      }
    >
      <Match when={props.outcome.ok && props.outcome.result}>
        {(result) => (
          <div role="status">
            <GuardrailTestFindings result={result()} />
          </div>
        )}
      </Match>
      <Match when={props.outcome.ok && props.outcome.answer}>
        {(answer) => (
          <div role="status">
            <DecisionTestAnswer answer={answer()} />
          </div>
        )}
      </Match>
    </Switch>
    <div class="guardrail-test__duration">Took {Math.round(props.outcome.duration_ms)} ms</div>
  </div>
);

export default GuardrailTestOutcome;
