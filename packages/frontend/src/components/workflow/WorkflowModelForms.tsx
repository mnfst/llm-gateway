import { Index, Show, type Component } from 'solid-js';
import {
  WORKFLOW_LIMITS,
  type WorkflowClassifierFailureOutput,
  type WorkflowClassifierNode,
  type WorkflowInferenceNode,
  type WorkflowModelSource,
} from 'manifest-shared';
import type { AvailableModel, CustomProviderData } from '../../services/api.js';
import { Field, ModelButton, Segmented } from './WorkflowFields.js';
import { IconClose, IconPlus } from './icons.js';
import { ResponseMark } from './WorkflowResponseMark.js';

interface ModelFormProps {
  models: AvailableModel[];
  customProviders: CustomProviderData[];
  onPickModel: () => void;
}

interface ClassifierProps extends ModelFormProps {
  node: WorkflowClassifierNode;
  onChange: (patch: Partial<WorkflowClassifierNode>) => void;
}

const FAILURE_BRANCHES: { value: WorkflowClassifierFailureOutput; label: string }[] = [
  { value: 'yes', label: 'Yes branch' },
  { value: 'no', label: 'No branch' },
];

interface QuestionProps {
  index: number;
  value: string;
  removable: boolean;
  onInput: (value: string) => void;
  onRemove: () => void;
}

const QuestionInput: Component<QuestionProps> = (props) => (
  <div class="wf-question">
    <textarea
      class="modal-card__input wf-input wf-input--area"
      rows={2}
      aria-label={`Question ${props.index + 1}`}
      maxLength={WORKFLOW_LIMITS.text}
      value={props.value}
      onInput={(event) => props.onInput(event.currentTarget.value)}
    />
    <Show when={props.removable}>
      <button
        type="button"
        class="wf-icon-button"
        aria-label={`Remove question ${props.index + 1}`}
        onClick={() => props.onRemove()}
      >
        <IconClose size={14} />
      </button>
    </Show>
  </div>
);

/** What the classifier is asked: one call per question, the highest score counts. */
const ClassifierPrompt: Component<Pick<ClassifierProps, 'node' | 'onChange'>> = (props) => {
  // An emptied list still shows one box to type in.
  const questions = () => (props.node.questions.length > 0 ? props.node.questions : ['']);
  const set = (next: string[]) => props.onChange({ questions: next });
  return (
    <>
      <Field
        label="Questions"
        hint="Yes/no questions about the last user message, asked at the same time. The highest score counts."
      >
        <Index each={questions()}>
          {(question, index) => (
            <QuestionInput
              index={index}
              value={question()}
              removable={questions().length > 1}
              onInput={(value) => set(questions().map((q, i) => (i === index ? value : q)))}
              onRemove={() => set(questions().filter((_, i) => i !== index))}
            />
          )}
        </Index>
        <Show when={questions().length < WORKFLOW_LIMITS.questions}>
          <button type="button" class="wf-text-button" onClick={() => set([...questions(), ''])}>
            <IconPlus size={13} />
            Add a question
          </button>
        </Show>
      </Field>
      <Field label="Guidance" for="wf-classifier-instruction" hint="Context and how strict to be.">
        <textarea
          id="wf-classifier-instruction"
          class="modal-card__input wf-input wf-input--area"
          rows={2}
          maxLength={WORKFLOW_LIMITS.text}
          value={props.node.instruction}
          onInput={(event) => props.onChange({ instruction: event.currentTarget.value })}
        />
      </Field>
    </>
  );
};

/** When the answer counts as "yes", and what happens when no answer comes. */
const ClassifierLimits: Component<Pick<ClassifierProps, 'node' | 'onChange'>> = (props) => (
  <>
    <Field
      label={`Take "yes" when the score is above ${props.node.threshold.toFixed(2)}`}
      for="wf-classifier-threshold"
    >
      <input
        id="wf-classifier-threshold"
        class="wf-range"
        type="range"
        min="0.01"
        max="0.99"
        step="0.01"
        value={props.node.threshold}
        onInput={(event) => props.onChange({ threshold: Number(event.currentTarget.value) })}
      />
    </Field>
    <Field label="Wait at most (milliseconds)" for="wf-classifier-timeout">
      <input
        id="wf-classifier-timeout"
        class="modal-card__input wf-input"
        type="number"
        min={WORKFLOW_LIMITS.timeoutMin}
        max={WORKFLOW_LIMITS.timeoutMax}
        step="100"
        value={props.node.timeoutMs}
        onChange={(event) => {
          const value = Number(event.currentTarget.value);
          if (Number.isFinite(value) && value > 0) props.onChange({ timeoutMs: Math.round(value) });
        }}
      />
    </Field>
    <Field
      label="If it fails or takes too long, take the"
      hint="Pick the branch that is safe when there is no answer."
    >
      <Segmented
        label="Branch on failure"
        value={props.node.onError}
        options={FAILURE_BRANCHES}
        onChange={(onError) => props.onChange({ onError })}
      />
    </Field>
  </>
);

export const WorkflowClassifierForm: Component<ClassifierProps> = (props) => (
  <>
    <Field
      label="Model that answers"
      hint="Shieldstral returns a score from 0 to 1. Any other model is read as a plain yes or no."
    >
      <ModelButton
        route={props.node.route}
        models={props.models}
        customProviders={props.customProviders}
        onClick={props.onPickModel}
      />
    </Field>
    <ClassifierPrompt node={props.node} onChange={props.onChange} />
    <ClassifierLimits node={props.node} onChange={props.onChange} />
  </>
);

interface InferenceProps extends ModelFormProps {
  node: WorkflowInferenceNode;
  onChange: (patch: Partial<WorkflowInferenceNode>) => void;
}

const MODEL_SOURCES: { value: WorkflowModelSource; label: string }[] = [
  { value: 'routing', label: "This key's routing" },
  { value: 'model', label: 'A specific model' },
];

const SOURCE_HINTS: Record<WorkflowModelSource, string> = {
  routing:
    'The request goes on as it does today: the default model of this key, its fallbacks and its custom routing rules.',
  model:
    'The request goes to this model only, without fallback. Use it to send a branch to a model of its own, such as one with zero data retention.',
};

export const WorkflowInferenceForm: Component<InferenceProps> = (props) => (
  <>
    <Field label="Which model answers" hint={SOURCE_HINTS[props.node.source]}>
      <Segmented
        label="Which model answers"
        value={props.node.source}
        options={MODEL_SOURCES}
        onChange={(source) => props.onChange({ source })}
      />
    </Field>
    <Show when={props.node.source === 'model'}>
      <Field label="Model">
        <ModelButton
          route={props.node.route}
          models={props.models}
          customProviders={props.customProviders}
          onClick={props.onPickModel}
        />
      </Field>
    </Show>
    <ResponseMark node={props.node} onChange={props.onChange} />
  </>
);
