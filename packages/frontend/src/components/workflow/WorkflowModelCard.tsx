import { Show, type Component, type JSX } from 'solid-js';
import type { WorkflowInferenceNode } from 'manifest-shared';
import {
  modelStepNote,
  modelStepSummary,
  modelStepTitle,
} from '../../services/workflow-display.js';
import {
  routeOfStep,
  routeStreams,
  type KeyRoute,
  type RouteCatalog,
} from '../../services/workflow-route-view.js';
import ModelDeprecationTag from '../ModelDeprecationTag.jsx';
import { routeIcon } from './RouteLabel.js';
import { IconModel, IconSwap } from './icons.js';

interface Props {
  node: WorkflowInferenceNode;
  catalog: RouteCatalog;
  /** True when a step reads the answer of this model before it is sent. */
  checked: boolean;
}

const route = (props: Pick<Props, 'node' | 'catalog'>): KeyRoute | undefined =>
  routeOfStep(props.node, props.catalog.routes);

/** The logo of the provider that answers; a neutral icon while the route has no model. */
export function modelTile(props: Pick<Props, 'node' | 'catalog'>): JSX.Element {
  const primary = route(props)?.primary;
  return primary ? routeIcon(primary, props.catalog.customProviders, 22) : <IconModel size={20} />;
}

/** The dot of a custom route, in the colour the route was given. */
export const RouteDot: Component<{ route: KeyRoute | undefined }> = (props) => (
  <Show when={props.route?.color}>
    {(color) => <span class={`wf-route-dot header-tier-modal__swatch--${color()}`} />}
  </Show>
);

/** The route of the step, its model, then its fallbacks and how the answer leaves. */
export const ModelText: Component<Props> = (props) => {
  const found = () => route(props);
  const ready = () => !!found()?.primary;
  return (
    <span class="wf-node__text">
      <span class="wf-node__title">
        <RouteDot route={found()} />
        <span class="wf-node__title-text">{modelStepTitle(props.node, props.catalog)}</span>
      </span>
      {/* Without a model the line is left to the "Choose a model" button drawn over it. */}
      <span
        class="wf-node__summary"
        classList={{ 'wf-node__summary--cta': !!found() && !ready() }}
        aria-hidden={!!found() && !ready() ? 'true' : undefined}
      >
        {modelStepSummary(props.node, props.catalog)}
      </span>
      <span class="wf-node__note">
        <Show when={ready()}>
          <ModelDeprecationTag
            provider={found()!.primary!.provider}
            model={found()!.primary!.model}
            link={false}
          />
        </Show>
        <Show when={ready() && routeStreams(found()!) && !props.checked}>
          <span class="wf-node__stream">Stream</span>
        </Show>
        <span class="wf-node__note-text">
          {modelStepNote(props.node, props.catalog, props.checked)}
        </span>
      </span>
    </span>
  );
};

/** What the model button of a step is called: it changes a model, or picks the first one. */
export function modelActionLabel(found: KeyRoute | undefined): string {
  return found?.primary ? 'Change model' : 'Choose a model';
}

interface ActionProps {
  route: KeyRoute;
  /** True while the route is being written. */
  busy: boolean;
  onOpen: () => void;
}

/**
 * Opens the model picker for the route of a step. It sits next to the step,
 * not inside it: a button cannot hold another one.
 */
export const ModelAction: Component<ActionProps> = (props) => (
  <button
    type="button"
    class="wf-model-action"
    classList={{ 'wf-model-action--cta': !props.route.primary }}
    title={props.route.primary ? 'Change model' : undefined}
    aria-label={modelActionLabel(props.route)}
    disabled={props.busy}
    onClick={(event) => {
      event.stopPropagation();
      props.onOpen();
    }}
  >
    <Show when={props.route.primary} fallback="Choose a model">
      <IconSwap size={14} />
    </Show>
  </button>
);
