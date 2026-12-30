import { Show, type Component } from 'solid-js';
import type { WorkflowGuardFileMode, WorkflowGuardNode, WorkflowReads } from 'manifest-shared';
import { READS_HINTS, READS_OPTIONS } from '../../services/workflow-decision-display.js';
import { Field, RadioList } from './WorkflowFields.js';

interface ReadsProps {
  /** What reads: "What the guardrail reads", "What the question is asked about". */
  label: string;
  value: WorkflowReads;
  onChange: (reads: WorkflowReads) => void;
}

/** What a step placed before the model reads of the request. */
export const ReadsField: Component<ReadsProps> = (props) => (
  <Field label={props.label} hint={READS_HINTS[props.value]}>
    <RadioList
      label={props.label}
      value={props.value}
      options={READS_OPTIONS}
      onChange={props.onChange}
    />
  </Field>
);

const FILE_OPTIONS: { value: WorkflowGuardFileMode; label: string }[] = [
  { value: 'pass', label: 'Let them through (the guardrail reads text only)' },
  { value: 'block', label: 'Stop them' },
];

const FILE_HINTS: Record<WorkflowGuardFileMode, string> = {
  pass: 'The text of the request is checked. Its images and files reach the model unread.',
  block: 'The request is stopped before the guardrail is called, and the caller is told why.',
};

interface ScopeProps {
  node: WorkflowGuardNode;
  onChange: (patch: Partial<WorkflowGuardNode>) => void;
}

/**
 * Before the model: how much of the request a Guardrail step reads, and what
 * it does with a request that carries something a guardrail cannot read.
 */
export const GuardScope: Component<ScopeProps> = (props) => {
  const files = () => props.node.files ?? 'pass';
  return (
    <>
      <Show
        when={props.node.action === 'block'}
        fallback={
          <p class="wf-field__hint" data-testid="guard-reads-note">
            This step reads the whole conversation: a value masked or redacted in the last message
            only would still leave with the earlier ones.
          </p>
        }
      >
        <ReadsField
          label="What the guardrail reads"
          value={props.node.reads}
          onChange={(reads) => props.onChange({ reads })}
        />
      </Show>
      <Field label="Requests with an image or a file" hint={FILE_HINTS[files()]}>
        <RadioList
          label="Requests with an image or a file"
          value={files()}
          options={FILE_OPTIONS}
          onChange={(mode) => props.onChange({ files: mode })}
        />
      </Field>
    </>
  );
};
