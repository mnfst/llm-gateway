import { Match, Show, Switch, type Component } from 'solid-js';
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
  { value: 'tag', label: 'Key tag' },
];

const KEY_LABELS: Record<WorkflowConditionSource, string> = {
  metadata: 'Metadata key',
  header: 'Header name',
  tag: 'Tag name',
};

const KEY_EXAMPLES: Record<WorkflowConditionSource, string> = {
  metadata: 'private',
  header: 'x-plan',
  tag: 'team',
};

const OPERATORS: { value: WorkflowConditionOperator; label: string }[] = [
  { value: 'equals', label: 'Is' },
  { value: 'contains', label: 'Contains' },
  { value: 'exists', label: 'Is set' },
];

/** Keeps only the characters a metadata key, a header name or a tag name may contain. */
export function sanitizeConditionKey(raw: string, source: WorkflowConditionSource): string {
  const lower = raw.toLowerCase();
  if (source === 'header') return lower.replace(/[^a-z0-9-]/g, '').slice(0, 64);
  const kept = lower.replace(/[^a-z0-9_-]/g, '');
  // A tag name starts with a letter or a digit.
  return source === 'tag' ? kept.replace(/^[_-]+/, '').slice(0, 40) : kept.slice(0, 32);
}

/** Where the value is read from, spelled out with the key being typed. */
const KeyHint: Component<{ node: WorkflowConditionNode }> = (props) => {
  const name = () => props.node.key || KEY_EXAMPLES[props.node.source];
  return (
    <Switch>
      <Match when={props.node.source === 'metadata'}>
        Read from <code>metadata.{name()}</code> in the request body, or from the{' '}
        <code>{workflowMetadataHeader(name())}</code> header.
      </Match>
      <Match when={props.node.source === 'header'}>
        Read from the <code>{name()}</code> header of the request.
      </Match>
      <Match when={props.node.source === 'tag'}>
        Read from the <code>{name()}</code> tag of this key. A request cannot change it.
      </Match>
    </Switch>
  );
};

const KeyField: Component<Props> = (props) => (
  <Field
    label={KEY_LABELS[props.node.source]}
    for="wf-condition-key"
    hint={<KeyHint node={props.node} />}
  >
    <input
      id="wf-condition-key"
      class="modal-card__input wf-input"
      type="text"
      autocomplete="off"
      spellcheck={false}
      placeholder={KEY_EXAMPLES[props.node.source]}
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
