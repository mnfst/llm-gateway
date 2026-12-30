import { Match, Show, Switch, type Component } from 'solid-js';
import {
  WORKFLOW_LIMITS,
  workflowMetadataHeader,
  type WorkflowConditionOperator,
  type WorkflowConditionRule,
  type WorkflowConditionSource,
} from 'manifest-shared';
import {
  conditionRuleName,
  conditionRuleSummary,
  sanitizeConditionKey,
} from '../../services/workflow-branches.js';
import { Field, Segmented } from './WorkflowFields.js';
import { IconChevron, IconClose, IconDown, IconUp } from './icons.js';

type RulePatch = Partial<Omit<WorkflowConditionRule, 'id'>>;

interface Props {
  rule: WorkflowConditionRule;
  index: number;
  /** How many branches the step has: the first cannot go up, the last cannot go down. */
  count: number;
  open: boolean;
  onToggle: () => void;
  onChange: (patch: RulePatch) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
}

const SOURCES: { value: WorkflowConditionSource; label: string }[] = [
  { value: 'header', label: 'Header' },
  { value: 'metadata', label: 'Metadata' },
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

/** Where the value is read from, and who sets it: the caller, or whoever manages the key. */
const KeyHint: Component<{ rule: WorkflowConditionRule }> = (props) => {
  const name = () => props.rule.key || KEY_EXAMPLES[props.rule.source];
  return (
    <Switch>
      <Match when={props.rule.source === 'metadata'}>
        Read from <code>metadata.{name()}</code> in the request body, or from the{' '}
        <code>{workflowMetadataHeader(name())}</code> header. The caller sets it.
      </Match>
      <Match when={props.rule.source === 'header'}>
        Read from the <code>{name()}</code> header of the request. The caller sets it.
      </Match>
      <Match when={props.rule.source === 'tag'}>
        Read from the <code>{name()}</code> tag of this key. Whoever manages the key sets it: a
        request cannot change it.
      </Match>
    </Switch>
  );
};

type FieldProps = Pick<Props, 'rule' | 'onChange'>;

const fieldId = (rule: WorkflowConditionRule, field: string) => `wf-rule-${rule.id}-${field}`;

/** The name a branch has on the canvas and in the runs. */
const NameField: Component<FieldProps> = (props) => (
  <Field
    label="Branch name"
    for={fieldId(props.rule, 'name')}
    hint="Shown on the canvas and in the runs."
  >
    <input
      id={fieldId(props.rule, 'name')}
      class="modal-card__input wf-input"
      type="text"
      autocomplete="off"
      maxLength={WORKFLOW_LIMITS.label}
      placeholder={conditionRuleSummary(props.rule)}
      value={props.rule.label}
      onInput={(event) => props.onChange({ label: event.currentTarget.value })}
    />
  </Field>
);

/** The header, metadata key or tag a branch reads. */
const KeyField: Component<FieldProps> = (props) => {
  const typeKey = (input: HTMLInputElement) => {
    const key = sanitizeConditionKey(input.value, props.rule.source);
    // A character the name cannot hold is taken out of the field as it is typed.
    if (input.value !== key) input.value = key;
    props.onChange({ key });
  };
  return (
    <Field
      label={KEY_LABELS[props.rule.source]}
      for={fieldId(props.rule, 'key')}
      hint={<KeyHint rule={props.rule} />}
    >
      <input
        id={fieldId(props.rule, 'key')}
        class="modal-card__input wf-input"
        type="text"
        autocomplete="off"
        spellcheck={false}
        placeholder={KEY_EXAMPLES[props.rule.source]}
        value={props.rule.key}
        onInput={(event) => typeKey(event.currentTarget)}
      />
    </Field>
  );
};

/** What the value read is compared with. */
const ValueField: Component<FieldProps> = (props) => (
  <Field
    label="Value"
    for={fieldId(props.rule, 'value')}
    hint="Upper and lower case are treated the same."
  >
    <input
      id={fieldId(props.rule, 'value')}
      class="modal-card__input wf-input"
      type="text"
      autocomplete="off"
      spellcheck={false}
      maxLength={128}
      placeholder="true"
      value={props.rule.value}
      onInput={(event) => props.onChange({ value: event.currentTarget.value })}
    />
  </Field>
);

/** What a branch checks: where it looks, the name it reads, and what it compares it with. */
const RuleFields: Component<FieldProps> = (props) => (
  <div class="wf-branch__fields">
    <NameField rule={props.rule} onChange={props.onChange} />
    <Field label="Look at">
      <Segmented
        label="Look at"
        value={props.rule.source}
        options={SOURCES}
        onChange={(source) =>
          props.onChange({ source, key: sanitizeConditionKey(props.rule.key, source) })
        }
      />
    </Field>
    <KeyField rule={props.rule} onChange={props.onChange} />
    <Field label="Condition">
      <Segmented
        label="Condition"
        value={props.rule.operator}
        options={OPERATORS}
        onChange={(operator) => props.onChange({ operator })}
      />
    </Field>
    <Show when={props.rule.operator !== 'exists'}>
      <ValueField rule={props.rule} onChange={props.onChange} />
    </Show>
  </div>
);

/** Moves a branch up or down, and takes it out. */
const RuleActions: Component<Pick<Props, 'rule' | 'index' | 'count' | 'onMove' | 'onRemove'>> = (
  props,
) => {
  const name = () => conditionRuleName(props.rule);
  return (
    <span class="wf-branch__actions">
      <button
        type="button"
        class="wf-icon-button"
        data-move="-1"
        aria-label={`Move the "${name()}" branch up`}
        disabled={props.index === 0}
        onClick={() => props.onMove(-1)}
      >
        <IconUp size={14} />
      </button>
      <button
        type="button"
        class="wf-icon-button"
        data-move="1"
        aria-label={`Move the "${name()}" branch down`}
        disabled={props.index === props.count - 1}
        onClick={() => props.onMove(1)}
      >
        <IconDown size={14} />
      </button>
      <button
        type="button"
        class="wf-icon-button"
        aria-label={`Remove the "${name()}" branch`}
        onClick={() => props.onRemove()}
      >
        <IconClose size={14} />
      </button>
    </span>
  );
};

/** One branch of an If step: its place and its name, and its settings once it is opened. */
const WorkflowConditionRuleRow: Component<Props> = (props) => (
  <li class="wf-branch" classList={{ 'wf-branch--open': props.open }} data-rule={props.rule.id}>
    <div class="wf-branch__head">
      <button
        type="button"
        class="wf-branch__toggle"
        aria-expanded={props.open}
        aria-controls={`wf-rule-${props.rule.id}`}
        onClick={() => props.onToggle()}
      >
        <span class="wf-branch__chevron" aria-hidden="true">
          <IconChevron size={13} />
        </span>
        <span class="wf-branch__index" aria-hidden="true">
          {props.index + 1}
        </span>
        <span class="wf-branch__name">{conditionRuleName(props.rule)}</span>
      </button>
      <RuleActions
        rule={props.rule}
        index={props.index}
        count={props.count}
        onMove={props.onMove}
        onRemove={props.onRemove}
      />
    </div>
    <div id={`wf-rule-${props.rule.id}`} hidden={!props.open}>
      <Show when={props.open}>
        <RuleFields rule={props.rule} onChange={props.onChange} />
      </Show>
    </div>
  </li>
);

export default WorkflowConditionRuleRow;
