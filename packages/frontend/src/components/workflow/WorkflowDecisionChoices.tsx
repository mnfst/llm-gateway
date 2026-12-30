import { Index, Show, createEffect, createSignal, on, type Component } from 'solid-js';
import {
  WORKFLOW_DECISION_LIMITS,
  type WorkflowDecisionChoice,
  type WorkflowDecisionNode,
} from 'manifest-shared';
import {
  canAddChoice,
  choiceNameProblem,
  fromPercent,
  nextChoiceName,
  normalizeChoiceName,
  toPercent,
  withChoices,
  type DecisionPatch,
} from '../../services/workflow-decision.js';
import { Field } from './WorkflowFields.js';
import { IconClose, IconPlus } from './icons.js';

interface Props {
  node: WorkflowDecisionNode;
  onChange: (patch: DecisionPatch) => void;
}

/** The longest name `WORKFLOW_DECISION_CHOICE_RE` accepts. */
const NAME_MAX = 32;

interface RowProps {
  index: number;
  choice: WorkflowDecisionChoice;
  choices: WorkflowDecisionChoice[];
  onRename: (value: string) => void;
  onDescribe: (description: string) => void;
  onRemove: () => void;
}

/** Why the name of an option cannot be kept, under its row. */
const ChoiceProblem: Component<{ reason: string | null }> = (props) => (
  <Show when={props.reason}>
    {(reason) => (
      <p class="wf-field__hint wf-choice__problem" role="alert">
        {reason()}
      </p>
    )}
  </Show>
);

/**
 * One option: its name, which is also the name of its branch, and what it
 * means for the model. A name that cannot be kept stays in the field with the
 * reason under it; the branch keeps its last good name meanwhile.
 */
const ChoiceRow: Component<RowProps> = (props) => {
  const [name, setName] = createSignal(props.choice.value);
  // The row shows another option once one above it is removed.
  createEffect(on(() => props.choice.value, setName, { defer: true }));
  const problem = () => choiceNameProblem(name(), props.choices, props.index);
  const type = (input: HTMLInputElement) => {
    const value = normalizeChoiceName(input.value);
    if (value !== input.value) input.value = value;
    setName(value);
    if (problem() === null && value !== props.choice.value) props.onRename(value);
  };
  return (
    <li class="wf-choice">
      <input
        class="modal-card__input wf-input wf-choice__name"
        classList={{ 'modal-card__input--error': problem() !== null }}
        type="text"
        aria-label={`Option ${props.index + 1} name`}
        aria-invalid={problem() !== null}
        maxLength={NAME_MAX}
        spellcheck={false}
        autocomplete="off"
        value={name()}
        onInput={(event) => type(event.currentTarget)}
      />
      <input
        class="modal-card__input wf-input"
        type="text"
        aria-label={`Option ${props.index + 1} description`}
        placeholder="When to pick it (optional)"
        maxLength={WORKFLOW_DECISION_LIMITS.description}
        value={props.choice.description}
        onInput={(event) => props.onDescribe(event.currentTarget.value)}
      />
      <button
        type="button"
        class="wf-icon-button"
        aria-label={`Remove option ${props.index + 1}`}
        onClick={() => props.onRemove()}
      >
        <IconClose size={14} />
      </button>
      <ChoiceProblem reason={problem()} />
    </li>
  );
};

/** The options the model chooses from. Each one is a branch of the step. */
const ChoiceList: Component<Props> = (props) => {
  const choices = () => props.node.choices;
  const set = (next: WorkflowDecisionChoice[], renamed?: { from: string; to: string }) =>
    props.onChange(withChoices(props.node, next, renamed));
  const patch = (index: number, change: Partial<WorkflowDecisionChoice>) =>
    choices().map((choice, at) => (at === index ? { ...choice, ...change } : choice));
  return (
    <Field
      label="Options"
      hint={`One branch per option, and "unsure" for a doubt. Up to ${WORKFLOW_DECISION_LIMITS.choices} options. A name is short and in lower case; the description tells the model when to pick the option.`}
    >
      <ul class="wf-choices">
        <Index each={choices()}>
          {(choice, index) => (
            <ChoiceRow
              index={index}
              choice={choice()}
              choices={choices()}
              onRename={(value) =>
                set(patch(index, { value }), { from: choice().value, to: value })
              }
              // A description changes no branch: the outputs are left alone.
              onDescribe={(description) =>
                props.onChange({ choices: patch(index, { description }) })
              }
              onRemove={() => set(choices().filter((_, at) => at !== index))}
            />
          )}
        </Index>
      </ul>
      <Show when={canAddChoice(choices())}>
        <button
          type="button"
          class="wf-text-button"
          onClick={() => set([...choices(), { value: nextChoiceName(choices()), description: '' }])}
        >
          <IconPlus size={13} />
          Add an option
        </button>
      </Show>
    </Field>
  );
};

/** Under which confidence in the option it picked the model counts as unsure. */
const MinConfidence: Component<Props> = (props) => {
  const percent = () => toPercent(props.node.minConfidence);
  return (
    <Field
      label={`Take "unsure" under ${percent()}% confidence`}
      for="wf-decision-confidence"
      hint="How sure the model must be of the option it picked. Under it, the request takes the unsure branch. A model that gives no confidence counts as unsure, unless the minimum is 0."
    >
      <input
        id="wf-decision-confidence"
        class="wf-range"
        type="range"
        min="0"
        max="100"
        step="1"
        value={percent()}
        onInput={(event) =>
          props.onChange({ minConfidence: fromPercent(Number(event.currentTarget.value)) })
        }
      />
    </Field>
  );
};

/** Settings of a choice: its options, and how confident the model must be. */
const WorkflowDecisionChoices: Component<Props> = (props) => (
  <>
    <ChoiceList node={props.node} onChange={props.onChange} />
    <MinConfidence node={props.node} onChange={props.onChange} />
  </>
);

export default WorkflowDecisionChoices;
