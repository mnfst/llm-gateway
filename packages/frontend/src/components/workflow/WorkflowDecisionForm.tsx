import { Show, type Component } from 'solid-js';
import {
  WORKFLOW_DECISION_LIMITS,
  WORKFLOW_LIMITS,
  type WorkflowDecisionNode,
} from 'manifest-shared';
import {
  toPercent,
  withKind,
  withNoBelow,
  withYesAt,
  type DecisionPatch,
} from '../../services/workflow-decision.js';
import {
  DECISION_KIND_HINTS,
  DECISION_KIND_OPTIONS,
  questionHint,
  thresholdSentence,
} from '../../services/workflow-decision-display.js';
import WorkflowDecisionChoices from './WorkflowDecisionChoices.js';
import WorkflowDecisionPicker from './WorkflowDecisionPicker.js';
import { Field, Segmented } from './WorkflowFields.js';
import { ReadsField } from './WorkflowScopeFields.js';

interface Props {
  node: WorkflowDecisionNode;
  onChange: (patch: DecisionPatch) => void;
}

const QUESTION_PLACEHOLDERS: Record<WorkflowDecisionNode['place'], string> = {
  request: 'Does this request ask for something outside the job of the assistant?',
  response: 'Does this answer give medical, legal or financial advice?',
};

/** What the decision model is asked, about the request or about the answer. */
const Question: Component<Props> = (props) => (
  <Field label="Question" for="wf-decision-question" hint={questionHint(props.node)}>
    <textarea
      id="wf-decision-question"
      class="modal-card__input wf-input wf-input--area"
      rows={3}
      maxLength={WORKFLOW_DECISION_LIMITS.instructions}
      placeholder={QUESTION_PLACEHOLDERS[props.node.place]}
      value={props.node.instructions}
      onInput={(event) => props.onChange({ instructions: event.currentTarget.value })}
    />
  </Field>
);

interface ThresholdProps {
  id: string;
  label: string;
  percent: number;
  onInput: (percent: number) => void;
}

const Threshold: Component<ThresholdProps> = (props) => (
  <div class="wf-threshold">
    <label class="wf-field__label" for={props.id}>
      {props.label} {props.percent}%
    </label>
    <input
      id={props.id}
      class="wf-range"
      type="range"
      min="0"
      max="100"
      step="1"
      value={props.percent}
      onInput={(event) => props.onInput(Number(event.currentTarget.value))}
    />
  </div>
);

/** Where "yes" starts and where "no" ends. What is between the two is a doubt. */
const Thresholds: Component<Props> = (props) => (
  <div class="wf-field">
    <div class="wf-thresholds">
      <Threshold
        id="wf-decision-yes"
        label="Yes from"
        percent={toPercent(props.node.yesAt)}
        onInput={(percent) => props.onChange(withYesAt(props.node, percent))}
      />
      <Threshold
        id="wf-decision-no"
        label="No under"
        percent={toPercent(props.node.noBelow)}
        onInput={(percent) => props.onChange(withNoBelow(props.node, percent))}
      />
    </div>
    <p class="wf-field__hint" data-testid="decision-thresholds">
      {thresholdSentence(props.node)}
    </p>
  </div>
);

interface MessageProps {
  id: string;
  label: string;
  hint: string;
  value: string;
  onInput: (value: string) => void;
}

const Message: Component<MessageProps> = (props) => (
  <Field label={props.label} for={props.id} hint={props.hint}>
    <textarea
      id={props.id}
      class="modal-card__input wf-input wf-input--area"
      rows={2}
      maxLength={WORKFLOW_LIMITS.text}
      value={props.value}
      onInput={(event) => props.onInput(event.currentTarget.value)}
    />
  </Field>
);

/** After the model: what the caller gets in place of an answer that is not let out. */
const AnswerMessages: Component<Props> = (props) => (
  <>
    <Message
      id="wf-decision-message"
      label="Sent instead of the answer on yes"
      hint="The answer is blocked: the caller gets this message, and the request shows as blocked."
      value={props.node.message}
      onInput={(message) => props.onChange({ message })}
    />
    <Message
      id="wf-decision-review-message"
      label="Sent instead of the answer while a person reviews it"
      hint="On a doubt, and when the decision model fails or declines: the request shows as held for review."
      value={props.node.reviewMessage}
      onInput={(reviewMessage) => props.onChange({ reviewMessage })}
    />
  </>
);

/** Before the model: a yes or no question, or a choice between options. */
const AnswerKind: Component<Props> = (props) => (
  <Field label="Type of answer" hint={DECISION_KIND_HINTS[props.node.kind]}>
    <Segmented
      label="Type of answer"
      value={props.node.kind}
      options={DECISION_KIND_OPTIONS}
      onChange={(kind) => {
        if (kind !== props.node.kind) props.onChange(withKind(props.node, kind));
      }}
    />
  </Field>
);

/**
 * Settings of a Decision step: who answers, the question, and what the answer
 * leads to. Before the model the step branches; after it, the step lets the
 * answer out, holds it for review or blocks it, so it only asks yes or no.
 */
const WorkflowDecisionForm: Component<Props> = (props) => {
  const onAnswer = () => props.node.place === 'response';
  return (
    <>
      <WorkflowDecisionPicker node={props.node} onChange={props.onChange} />
      <Question node={props.node} onChange={props.onChange} />
      <Show when={!onAnswer()}>
        <ReadsField
          label="What the question is asked about"
          value={props.node.reads}
          onChange={(reads) => props.onChange({ reads })}
        />
        <AnswerKind node={props.node} onChange={props.onChange} />
      </Show>
      <Show
        when={onAnswer() || props.node.kind === 'predicate'}
        fallback={<WorkflowDecisionChoices node={props.node} onChange={props.onChange} />}
      >
        <Thresholds node={props.node} onChange={props.onChange} />
      </Show>
      <Show when={onAnswer()}>
        <AnswerMessages node={props.node} onChange={props.onChange} />
      </Show>
    </>
  );
};

export default WorkflowDecisionForm;
