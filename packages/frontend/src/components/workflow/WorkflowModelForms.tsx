import { Show, type Component } from 'solid-js';
import type { WorkflowInferenceNode, WorkflowModelSource } from 'manifest-shared';
import type { AvailableModel, CustomProviderData } from '../../services/api.js';
import { Field, ModelButton, Segmented } from './WorkflowFields.js';
import { ResponseMark } from './WorkflowResponseMark.js';

interface InferenceProps {
  node: WorkflowInferenceNode;
  models: AvailableModel[];
  customProviders: CustomProviderData[];
  onPickModel: () => void;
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
