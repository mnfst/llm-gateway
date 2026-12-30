import { Index, Show, type Component } from 'solid-js';
import type { ModelRoute } from 'manifest-shared';
import type { ModelParamsStore } from '../../services/model-params-store.js';
import {
  MAX_FALLBACKS,
  cannotStream,
  moveFallback,
  routeModelLabel,
  type KeyRoute,
  type RouteCatalog,
} from '../../services/workflow-route-view.js';
import ModelDeprecationTag from '../ModelDeprecationTag.jsx';
import ModelParamsAffordance from '../ModelParamsAffordance.jsx';
import { routeIcon } from './RouteLabel.js';
import { ModelButton } from './WorkflowFields.js';
import { IconClose, IconDown, IconPlus, IconUp } from './icons.js';

interface Props {
  agentName: string;
  route: KeyRoute;
  catalog: RouteCatalog;
  params: ModelParamsStore;
  /** True while the route is being written. */
  busy: boolean;
  onPickModel: () => void;
  onAddFallback: () => void;
  /** The fallbacks in a new order, or with one taken out. Settles once they are written. */
  onFallbacks: (next: ModelRoute[]) => Promise<unknown>;
}

/** The saved parameters of one model of the route. */
const Params: Component<Pick<Props, 'agentName' | 'route' | 'params'> & { model: ModelRoute }> = (
  props,
) => (
  <ModelParamsAffordance
    agentName={props.agentName}
    provider={props.model.provider}
    authType={props.model.authType}
    model={props.model.model}
    slotLabel={`${props.route.name} · ${props.model.model}`}
    scope={props.route.paramsScope}
    getParams={props.params.get}
    setParams={props.params.set}
  />
);

/** The model that answers first, and the button that changes it. */
export const RouteModel: Component<Props> = (props) => (
  <div class="wf-field">
    <span class="wf-field__label">Model</span>
    <div class="wf-route-model">
      <ModelButton
        route={props.route.primary}
        models={props.catalog.models}
        customProviders={props.catalog.customProviders}
        disabled={props.busy}
        onClick={props.onPickModel}
      />
      <Show when={props.route.primary}>
        {(primary) => (
          <Params
            agentName={props.agentName}
            route={props.route}
            params={props.params}
            model={primary()}
          />
        )}
      </Show>
    </div>
    <Show when={props.route.primary}>
      {(primary) => <ModelDeprecationTag provider={primary().provider} model={primary().model} />}
    </Show>
    <Show when={!props.route.primary}>
      <p class="wf-field__hint">
        {props.route.id === null ? (
          <>
            Requests that name a model still work. <code>auto</code> requests get an error message.
          </>
        ) : (
          'Until it has a model, this route sends its requests to the default route.'
        )}
      </p>
    </Show>
  </div>
);

interface RowProps extends Props {
  model: ModelRoute;
  index: number;
}

/** Gives the focus back to the fallback that moved: its buttons changed place with it. */
function focusMoved(list: HTMLElement | undefined, index: number, delta: -1 | 1): void {
  const row = list?.querySelectorAll('[data-fallback]')[index + delta];
  const button = (way: number) =>
    row?.querySelector<HTMLButtonElement>(`[data-move="${way}"]:not([disabled])`);
  (button(delta) ?? button(-delta))?.focus();
}

type RowActions = RowProps & { name: string; onMove: (delta: -1 | 1) => void };

/** Moves a fallback up or down, and takes it out. */
const FallbackActions: Component<RowActions> = (props) => {
  const without = () => props.route.fallbacks.filter((_, at) => at !== props.index);
  return (
    <>
      <button
        type="button"
        class="wf-icon-button"
        data-move="-1"
        aria-label={`Move the fallback ${props.name} up`}
        disabled={props.index === 0}
        onClick={() => props.onMove(-1)}
      >
        <IconUp size={14} />
      </button>
      <button
        type="button"
        class="wf-icon-button"
        data-move="1"
        aria-label={`Move the fallback ${props.name} down`}
        disabled={props.index === props.route.fallbacks.length - 1}
        onClick={() => props.onMove(1)}
      >
        <IconDown size={14} />
      </button>
      <button
        type="button"
        class="wf-icon-button"
        aria-label={`Remove the fallback ${props.name}`}
        disabled={props.busy}
        onClick={() => void props.onFallbacks(without())}
      >
        <IconClose size={14} />
      </button>
    </>
  );
};

/** One fallback: its place, its model, its parameters, and the buttons that move or remove it. */
const FallbackRow: Component<RowProps & { onMove: (delta: -1 | 1) => void }> = (props) => {
  const name = () => routeModelLabel(props.model, props.catalog.models);
  const skipped = () =>
    props.route.responseMode === 'stream' && cannotStream(props.model, props.catalog);
  return (
    <li class="wf-fallback" data-fallback>
      <span class="wf-fallback__index" aria-hidden="true">
        {props.index + 1}
      </span>
      <span class="wf-fallback__icon">
        {routeIcon(props.model, props.catalog.customProviders, 18)}
      </span>
      <span class="wf-fallback__text">
        <span class="wf-fallback__name" title={props.model.model}>
          {name()}
        </span>
        <Show when={props.model.keyLabel}>
          <span class="wf-fallback__key">Key: {props.model.keyLabel}</span>
        </Show>
        <Show when={skipped()}>
          <span class="routing-card__skipped-badge">Skipped in Stream</span>
        </Show>
        <ModelDeprecationTag provider={props.model.provider} model={props.model.model} />
      </span>
      <Params
        agentName={props.agentName}
        route={props.route}
        params={props.params}
        model={props.model}
      />
      <FallbackActions {...props} name={name()} />
    </li>
  );
};

/** Adds a fallback, until the route has as many as it can hold. */
const AddFallback: Component<Pick<Props, 'route' | 'busy' | 'onAddFallback'>> = (props) => (
  <Show
    when={props.route.fallbacks.length < MAX_FALLBACKS}
    fallback={<p class="wf-field__hint">A route has at most {MAX_FALLBACKS} fallbacks.</p>}
  >
    <button
      type="button"
      class="wf-text-button"
      disabled={props.busy || !props.route.primary}
      onClick={() => props.onAddFallback()}
    >
      <IconPlus size={13} />
      Add a fallback
    </button>
  </Show>
);

/** The models tried in order when the first one fails. */
export const RouteFallbacks: Component<Props> = (props) => {
  let list: HTMLOListElement | undefined;
  // The move buttons stay enabled while a write is under way, so the focus is
  // not lost: a second move just waits for the first.
  const move = async (index: number, delta: -1 | 1) => {
    if (props.busy) return;
    await props.onFallbacks(moveFallback(props.route.fallbacks, index, delta));
    focusMoved(list, index, delta);
  };
  return (
    <div class="wf-field">
      <span class="wf-field__label" id="wf-fallbacks-label">
        Fallbacks
      </span>
      <Show
        when={props.route.fallbacks.length > 0}
        fallback={
          <p class="wf-field__hint">
            No fallback. Add one to still get an answer when the model fails.
          </p>
        }
      >
        <ol ref={list} class="wf-fallbacks" aria-labelledby="wf-fallbacks-label">
          {/* By place, not by model: a row keeps its element, and the focus, when the list is read again. */}
          <Index each={props.route.fallbacks}>
            {(model, index) => (
              <FallbackRow
                {...props}
                model={model()}
                index={index}
                onMove={(delta) => void move(index, delta)}
              />
            )}
          </Index>
        </ol>
        <p class="wf-field__hint">Tried in this order when the model fails.</p>
      </Show>
      <AddFallback route={props.route} busy={props.busy} onAddFallback={props.onAddFallback} />
    </div>
  );
};
