import { Show, type Component } from 'solid-js';
import {
  workflowMetadataHeader,
  type WorkflowConditionNode,
  type WorkflowConditionOperator,
  type WorkflowConditionSource,
} from 'manifest-shared';
import { Field, Segmented } from './WorkflowFields.js';

interface Props {
  node: WorkflowConditionNode;
  onChange: (patch: Partial<WorkflowConditionNode>) => void;
}

const SOURCES: { value: WorkflowConditionSource; label: string }[] = [
  { value: 'metadata', label: 'Metadata' },
  { value: 'header', label: 'Header' },
];

const OPERATORS: { value: WorkflowConditionOperator; label: string }[] = [
  { value: 'equals', label: 'Is' },
  { value: 'contains', label: 'Contains' },
  { value: 'exists', label: 'Is set' },
];

/** Keeps only the characters a metadata key or header name may contain. */
export function sanitizeConditionKey(raw: string, source: WorkflowConditionSource): string {
  const lower = raw.toLowerCase();
  return source === 'header'
    ? lower.replace(/[^a-z0-9-]/g, '').slice(0, 64)
    : lower.replace(/[^a-z0-9_-]/g, '').slice(0, 32);
}

/** Where the value is read from, spelled out with the key being typed. */
const KeyHint: Component<{ node: WorkflowConditionNode }> = (props) => {
  const name = () => props.node.key || (props.node.source === 'metadata' ? 'private' : 'x-plan');
  return (
    <Show
      when={props.node.source === 'metadata'}
      fallback={
        <>
          Read from the <code>{name()}</code> header of the request.
        </>
      }
    >
      Read from <code>metadata.{name()}</code> in the request body, or from the{' '}
      <code>{workflowMetadataHeader(name())}</code> header.
    </Show>
  );
};

const KeyField: Component<Props> = (props) => (
  <Field
    label={props.node.source === 'metadata' ? 'Metadata key' : 'Header name'}
    for="wf-condition-key"
    hint={<KeyHint node={props.node} />}
  >
    <input
      id="wf-condition-key"
      class="modal-card__input wf-input"
      type="text"
      autocomplete="off"
      spellcheck={false}
      placeholder={props.node.source === 'metadata' ? 'private' : 'x-plan'}
      value={props.node.key}
      onInput={(event) =>
        props.onChange({ key: sanitizeConditionKey(event.currentTarget.value, props.node.source) })
      }
    />
  </Field>
);

const ValueField: Component<Props> = (props) => (
  <Field label="Value" for="wf-condition-value" hint="Upper and lower case are treated the same.">
    <input
      id="wf-condition-value"
      class="modal-card__input wf-input"
      type="text"
      autocomplete="off"
      spellcheck={false}
      maxLength={128}
      placeholder="true"
      value={props.node.value}
      onInput={(event) => props.onChange({ value: event.currentTarget.value })}
    />
  </Field>
);

/** Settings of an If step: what to look at and what to compare it with. */
const WorkflowConditionForm: Component<Props> = (props) => (
  <>
    <Field label="Look at">
      <Segmented
        label="Look at"
        value={props.node.source}
        options={SOURCES}
        onChange={(source) =>
          props.onChange({ source, key: sanitizeConditionKey(props.node.key, source) })
        }
      />
    </Field>
    <KeyField node={props.node} onChange={props.onChange} />
    <Field label="Condition">
      <Segmented
        label="Condition"
        value={props.node.operator}
        options={OPERATORS}
        onChange={(operator) => props.onChange({ operator })}
      />
    </Field>
    <Show when={props.node.operator !== 'exists'}>
      <ValueField node={props.node} onChange={props.onChange} />
    </Show>
  </>
);

export default WorkflowConditionForm;
