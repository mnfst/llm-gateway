import { Show, type Component } from 'solid-js';
import {
  GUARDRAIL_PROVIDER_BY_ID,
  WORKFLOW_DEFAULT_GUARD_MESSAGE,
  WORKFLOW_LIMITS,
  type WorkflowBlockNode,
  type WorkflowGuardAction,
  type WorkflowGuardNode,
} from 'manifest-shared';
import { Field, Segmented } from './WorkflowFields.js';
import WorkflowGuardrailPicker from './WorkflowGuardrailPicker.js';
import { GuardScope } from './WorkflowScopeFields.js';

interface GuardProps {
  node: WorkflowGuardNode;
  /** True when the step sits after the model. */
  onAnswer: boolean;
  onChange: (patch: Partial<WorkflowGuardNode>) => void;
}

const ACTIONS: { value: WorkflowGuardAction; label: string }[] = [
  { value: 'mask', label: 'Mask' },
  { value: 'redact', label: 'Redact' },
  { value: 'block', label: 'Block' },
];

const ACTION_HINTS: Record<WorkflowGuardAction, string> = {
  mask: 'Each value is replaced with a placeholder such as [EMAIL_1] before the request leaves. Add a Restore data step after the model to put the values back in the answer.',
  redact:
    'Each value is replaced with a label such as [EMAIL]. It cannot be put back in the answer.',
  block: 'The request is stopped as soon as one value is found. No model is called.',
};

/** What the caller gets in place of an answer when the step stops the request or the answer. */
const GuardMessage: Component<Pick<GuardProps, 'node' | 'onChange'>> = (props) => (
  <Field label="Answer sent to the caller" for="wf-guard-message">
    <textarea
      id="wf-guard-message"
      class="modal-card__input wf-input wf-input--area"
      rows={2}
      maxLength={WORKFLOW_LIMITS.text}
      placeholder={WORKFLOW_DEFAULT_GUARD_MESSAGE}
      value={props.node.message}
      onInput={(event) => props.onChange({ message: event.currentTarget.value })}
    />
  </Field>
);

/** Settings of a Guardrail step: the guardrail that checks, and what the step does with what it finds. */
export const WorkflowGuardForm: Component<GuardProps> = (props) => {
  /** A verdict has nothing to mask, and an answer is only stopped: both can just block. */
  const blockOnly = () =>
    props.onAnswer ||
    (props.node.guardrail !== null &&
      GUARDRAIL_PROVIDER_BY_ID[props.node.guardrail.provider].returns === 'verdict');
  return (
    <>
      <WorkflowGuardrailPicker
        node={props.node}
        onAnswer={props.onAnswer}
        onChange={props.onChange}
      />
      <Show
        when={!blockOnly()}
        fallback={
          <p class="wf-field__hint wf-field__hint--lead">
            {props.onAnswer
              ? 'The answer is stopped when this guardrail flags it, and the caller gets the message below instead.'
              : 'The request is stopped when this guardrail flags it. No model is called.'}
          </p>
        }
      >
        <Field label="When a value is found" hint={ACTION_HINTS[props.node.action]}>
          <Segmented
            label="Action"
            value={props.node.action}
            options={ACTIONS}
            onChange={(action) => props.onChange({ action })}
          />
        </Field>
      </Show>
      <Show when={props.node.action === 'block'}>
        <GuardMessage node={props.node} onChange={props.onChange} />
      </Show>
      <Show when={!props.onAnswer}>
        <GuardScope node={props.node} onChange={props.onChange} />
      </Show>
    </>
  );
};

interface BlockProps {
  node: WorkflowBlockNode;
  /** True when the "unsure" branch of a Decision step leads here. */
  afterUnsure?: boolean;
  onChange: (patch: Partial<WorkflowBlockNode>) => void;
}

export const WorkflowBlockForm: Component<BlockProps> = (props) => (
  <>
    <Field
      label="Answer sent to the caller"
      for="wf-block-message"
      hint="Sent as the assistant's answer. No model is called, and the request shows as blocked in the Requests log."
    >
      <textarea
        id="wf-block-message"
        class="modal-card__input wf-input wf-input--area"
        rows={3}
        maxLength={WORKFLOW_LIMITS.text}
        value={props.node.message}
        onInput={(event) => props.onChange({ message: event.currentTarget.value })}
      />
    </Field>
    <Show when={props.afterUnsure}>
      <p class="wf-inspector__note" data-testid="block-review-note">
        The "unsure" branch of a Decision step leads here. A request that comes that way shows as
        held for review, not as blocked. The caller gets the same message either way.
      </p>
    </Show>
  </>
);

export const WorkflowRestoreNote: Component = () => (
  <p class="wf-inspector__note">
    Placeholders such as <code>[EMAIL_1]</code> in the answer are replaced with the values a
    Guardrail step masked in this request, in streamed answers and in tool calls too. The values
    stay in memory for the time of the request and are never stored: recordings and logs keep the
    masked text.
  </p>
);
