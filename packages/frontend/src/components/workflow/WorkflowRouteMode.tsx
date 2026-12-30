import { For, Show, type Component } from 'solid-js';
import type { ResponseMode } from '../../services/api.js';
import { ANSWER_IN_ONE_PIECE } from '../../services/workflow-display.js';
import {
  routeAsTier,
  type KeyRoute,
  type RouteCatalog,
} from '../../services/workflow-route-view.js';
import { getIncompatibleModels, type IncompatibleModel } from '../ResponseModeModal.jsx';
import { Field, Segmented } from './WorkflowFields.js';

interface Props {
  route: KeyRoute;
  catalog: RouteCatalog;
  /** True when a step reads the answer of the model before it is sent. */
  checked: boolean;
  /** True while the route is being written. */
  busy: boolean;
  onMode: (mode: ResponseMode) => void;
  /** Opens a picker that only offers models that can stream, in place of the model at `position`. */
  onReplace: (position: 'primary' | number) => void;
}

const MODE_HINTS: Record<ResponseMode, string> = {
  buffered:
    'A request that asks for a stream gets one. The others get the answer in one piece. Every model can be used.',
  stream:
    'Every answer is streamed as the model writes it, whatever the request asks. Only models that can stream are used.',
};

/** "Primary" → the first model; "Fallback 2" → the fallback at index 1. */
function positionOf(item: IncompatibleModel): 'primary' | number {
  return item.position === 'Primary' ? 'primary' : parseInt(item.position.slice(9), 10) - 1;
}

/** The models that keep the route from always streaming, each with the way to change it. */
const StreamBlockers: Component<{ items: IncompatibleModel[]; onReplace: Props['onReplace'] }> = (
  props,
) => (
  <div class="response-mode-modal__blocker">
    <p class="response-mode-modal__blocker-text">
      Stream mode is unavailable because{' '}
      {props.items.length === 1 ? 'this model does' : 'these models do'} not support streaming.
      Change {props.items.length === 1 ? 'it' : 'them'} to enable stream mode.
    </p>
    <div class="response-mode-modal__blocker-list">
      <For each={props.items}>
        {(item) => (
          <div class="response-mode-modal__blocker-row">
            <span class="response-mode-modal__blocker-model">{item.model}</span>
            <span class="response-mode-modal__blocker-meta">{item.position}</span>
            <button
              type="button"
              class="btn btn--outline btn--sm"
              aria-label={`Change ${item.model}`}
              onClick={() => props.onReplace(positionOf(item))}
            >
              Change
            </button>
          </div>
        )}
      </For>
    </div>
  </div>
);

/** How the answers of a route leave: as the request asks, or always as a stream. */
const WorkflowRouteMode: Component<Props> = (props) => {
  const blockers = () => getIncompatibleModels([routeAsTier(props.route)], props.catalog.models);
  const streams = () => props.route.responseMode === 'stream';
  // A route with no model, or with a model that cannot stream, cannot always stream.
  const locked = () => !streams() && (!props.route.primary || blockers().length > 0);
  return (
    <Field label="Answers">
      <Segmented<ResponseMode>
        label="Answers"
        value={props.route.responseMode}
        options={[
          { value: 'buffered', label: 'As the caller asks', disabled: props.busy },
          { value: 'stream', label: 'Always stream', disabled: props.busy || locked() },
        ]}
        onChange={(mode) => {
          if (mode !== props.route.responseMode) props.onMode(mode);
        }}
      />
      <p class="wf-field__hint">{MODE_HINTS[props.route.responseMode]}</p>
      <Show when={!streams() && blockers().length > 0}>
        <StreamBlockers items={blockers()} onReplace={props.onReplace} />
      </Show>
      <Show when={props.checked}>
        <p class="wf-field__hint wf-field__hint--warn">
          A step checks the answer of this model: whatever is chosen here, the answer is{' '}
          {ANSWER_IN_ONE_PIECE}.
        </p>
      </Show>
    </Field>
  );
};

export default WorkflowRouteMode;
