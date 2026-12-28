import { For, Show, type Component } from 'solid-js';
import {
  GUARDRAIL_PROVIDER_BY_ID,
  WORKFLOW_AI_ENTITY_KINDS,
  WORKFLOW_DEFAULT_GUARD_MESSAGE,
  WORKFLOW_DETECTORS,
  WORKFLOW_DETECTOR_DEFS,
  WORKFLOW_LIMITS,
  type WorkflowAiEntityKind,
  type WorkflowBlockNode,
  type WorkflowDetectorId,
  type WorkflowGuardAction,
  type WorkflowGuardAiDetection,
  type WorkflowGuardFailureMode,
  type WorkflowGuardNode,
} from 'manifest-shared';
import type { AvailableModel, CustomProviderData } from '../../services/api.js';
import { Field, ModelButton, Segmented } from './WorkflowFields.js';
import WorkflowGuardrailPicker from './WorkflowGuardrailPicker.js';

interface GuardProps {
  node: WorkflowGuardNode;
  /** True when the step sits after the model. */
  onAnswer: boolean;
  models: AvailableModel[];
  customProviders: CustomProviderData[];
  onPickModel: () => void;
  onChange: (patch: Partial<WorkflowGuardNode>) => void;
}

const ACTIONS: { value: WorkflowGuardAction; label: string }[] = [
  { value: 'mask', label: 'Mask' },
  { value: 'redact', label: 'Remove' },
  { value: 'block', label: 'Block' },
];

const ACTION_HINTS: Record<WorkflowGuardAction, string> = {
  mask: 'Each value is replaced with a placeholder such as [EMAIL_1] before the request leaves. Add a Restore step after the model to put the values back in the answer.',
  redact:
    'Each value is replaced with a label such as [EMAIL]. It cannot be put back in the answer.',
  block: 'The request is stopped as soon as one value is found. No model is called.',
};

const KIND_LABELS: Record<WorkflowAiEntityKind, string> = {
  person: 'People',
  organization: 'Organizations',
  address: 'Postal addresses',
};

const FAILURE_MODES: { value: WorkflowGuardFailureMode; label: string }[] = [
  { value: 'block', label: 'Stop the request' },
  { value: 'continue', label: 'Go on without it' },
];

function toggled<T>(list: readonly T[], value: T, order: readonly T[]): T[] {
  const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  return order.filter((v) => next.includes(v));
}

interface CheckProps {
  checked: boolean;
  label: string;
  hint?: string;
  onToggle: () => void;
}

const Check: Component<CheckProps> = (props) => (
  <label class="wf-check">
    <input type="checkbox" checked={props.checked} onChange={() => props.onToggle()} />
    <span class="wf-check__label">{props.label}</span>
    <Show when={props.hint}>
      <span class="wf-check__hint">{props.hint}</span>
    </Show>
  </label>
);

/** The patterns found without a model: each one is checked, not only matched. */
const Detectors: Component<Pick<GuardProps, 'node' | 'onChange'>> = (props) => {
  const toggle = (id: WorkflowDetectorId) =>
    props.onChange({ detectors: toggled(props.node.detectors, id, WORKFLOW_DETECTORS) });
  return (
    <Field label="Look for" hint="Found by the gateway itself: no model call, no added cost.">
      <div class="wf-checks">
        <For each={[...WORKFLOW_DETECTORS]}>
          {(id) => (
            <Check
              checked={props.node.detectors.includes(id)}
              label={WORKFLOW_DETECTOR_DEFS[id].label}
              hint={WORKFLOW_DETECTOR_DEFS[id].hint}
              onToggle={() => toggle(id)}
            />
          )}
        </For>
      </div>
    </Field>
  );
};

function parseTerms(text: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const line of text.split('\n')) {
    const term = line.trim().slice(0, WORKFLOW_LIMITS.term);
    const key = term.toLowerCase();
    if (term.length < 2 || seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
  }
  return terms.slice(0, WORKFLOW_LIMITS.terms);
}

const Terms: Component<Pick<GuardProps, 'node' | 'onChange'>> = (props) => (
  <Field
    label="Names and words of your own"
    for="wf-guard-terms"
    hint="One per line: customer names, project code names, internal identifiers. Matched whole, whatever the case."
  >
    <textarea
      id="wf-guard-terms"
      class="modal-card__input wf-input wf-input--area"
      rows={3}
      placeholder={'Jane Cooper\nProject Bluebird'}
      value={props.node.terms.join('\n')}
      onChange={(event) => props.onChange({ terms: parseTerms(event.currentTarget.value) })}
    />
  </Field>
);

const DEFAULT_AI: WorkflowGuardAiDetection = {
  route: null,
  kinds: ['person'],
  timeoutMs: WORKFLOW_LIMITS.aiTimeoutDefault,
  onError: 'block',
};

/** Optional: a model reads the request and names the people, companies or addresses in it. */
const AiDetection: Component<GuardProps> = (props) => {
  const ai = () => props.node.ai;
  const set = (patch: Partial<WorkflowGuardAiDetection>) =>
    props.onChange({ ai: { ...(ai() ?? DEFAULT_AI), ...patch } });
  return (
    <div class="wf-field">
      <div class="wf-field__row">
        <span class="wf-field__label">Find names with a model</span>
        <button
          type="button"
          class="settings-switch"
          classList={{ 'settings-switch--on': ai() !== null }}
          role="switch"
          aria-checked={ai() !== null}
          aria-label="Find names with a model"
          onClick={() => props.onChange({ ai: ai() ? null : DEFAULT_AI })}
        >
          <span class="settings-switch__track">
            <span class="settings-switch__thumb" />
          </span>
        </button>
      </div>
      <p class="wf-field__hint">
        Names have no fixed shape, so a model has to find them. That model reads the request before
        it is masked: pick one you trust with the data, such as a local model.
      </p>
      <Show when={ai()}>
        {(current) => (
          <div class="wf-subfields">
            <ModelButton
              route={current().route}
              models={props.models}
              customProviders={props.customProviders}
              onClick={props.onPickModel}
            />
            <div class="wf-checks">
              <For each={[...WORKFLOW_AI_ENTITY_KINDS]}>
                {(kind) => (
                  <Check
                    checked={current().kinds.includes(kind)}
                    label={KIND_LABELS[kind]}
                    onToggle={() =>
                      set({ kinds: toggled(current().kinds, kind, WORKFLOW_AI_ENTITY_KINDS) })
                    }
                  />
                )}
              </For>
            </div>
            <Field label="If that model fails or takes too long">
              <Segmented
                label="When detection fails"
                value={current().onError}
                options={FAILURE_MODES}
                onChange={(onError) => set({ onError })}
              />
            </Field>
          </div>
        )}
      </Show>
    </div>
  );
};

/** Settings of a Guardrail step: what it looks for and what it does with it. */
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
      </Show>
      <Show when={!props.node.guardrail}>
        <Detectors node={props.node} onChange={props.onChange} />
        <Terms node={props.node} onChange={props.onChange} />
        <Show when={!props.onAnswer}>
          <AiDetection {...props} />
        </Show>
      </Show>
    </>
  );
};

interface BlockProps {
  node: WorkflowBlockNode;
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
