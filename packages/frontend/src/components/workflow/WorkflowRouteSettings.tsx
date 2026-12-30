import { For, Show, createEffect, createSignal, on, type Component } from 'solid-js';
import { TIER_COLORS, type TierColor } from 'manifest-shared';
import type { KeyRoute } from '../../services/workflow-route-view.js';
import WorkflowConfirm from './WorkflowConfirm.js';
import { Field, radioKeyDown, radioTabIndex } from './WorkflowFields.js';
import { IconTrash } from './icons.js';
import '../../styles/routing-header-tiers.css';

interface Props {
  /** A custom route: the default one has no name or colour to change. */
  route: KeyRoute;
  /** Every route of the key: two cannot have the same name. */
  routes: readonly KeyRoute[];
  /** True when another step, or a saved step, sends requests to this route. */
  inUse: boolean;
  /** True while the route is being written. */
  busy: boolean;
  onRename: (name: string) => void;
  onColor: (color: TierColor) => void;
  onDelete: () => void;
}

export const ROUTE_NAME_MAX = 32;

/** Why a name cannot be given to the route; null when it can. */
export function routeNameProblem(
  name: string,
  route: KeyRoute,
  routes: readonly KeyRoute[],
): string | null {
  const wanted = name.trim().toLowerCase();
  if (wanted === '') return 'Give the route a name.';
  const taken = routes.some(
    (other) => other.id !== null && other.id !== route.id && other.name.toLowerCase() === wanted,
  );
  return taken ? 'Another route has this name.' : null;
}

/** The name of the route. It is written when the field is left, or on Enter. */
const RouteName: Component<Pick<Props, 'route' | 'routes' | 'busy' | 'onRename'>> = (props) => {
  const [name, setName] = createSignal(props.route.name);
  // Another route, or the name the server kept: the field shows it.
  createEffect(
    on(
      () => [props.route.id, props.route.name],
      () => setName(props.route.name),
    ),
  );
  const problem = () => routeNameProblem(name(), props.route, props.routes);
  const commit = () => {
    const next = name().trim();
    if (problem() !== null) {
      setName(props.route.name);
      return;
    }
    if (next !== props.route.name) props.onRename(next);
  };
  return (
    <Field label="Route name" for="wf-route-name">
      <input
        id="wf-route-name"
        class="modal-card__input wf-input"
        classList={{ 'modal-card__input--error': problem() !== null }}
        type="text"
        autocomplete="off"
        maxLength={ROUTE_NAME_MAX}
        aria-invalid={problem() !== null}
        aria-describedby={problem() !== null ? 'wf-route-name-problem' : undefined}
        disabled={props.busy}
        value={name()}
        onInput={(event) => setName(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      <Show when={problem()}>
        {(reason) => (
          <p class="wf-field__hint wf-field__hint--warn" id="wf-route-name-problem" role="alert">
            {reason()}
          </p>
        )}
      </Show>
    </Field>
  );
};

/** The colour of the route's dot on the canvas and of its badge in the Requests log. */
const RouteColor: Component<Pick<Props, 'route' | 'busy' | 'onColor'>> = (props) => (
  <Field label="Colour">
    <div class="header-tier-modal__swatches" role="radiogroup" aria-label="Colour">
      <For each={TIER_COLORS}>
        {(color, index) => (
          <button
            type="button"
            role="radio"
            aria-checked={props.route.color === color}
            aria-label={color}
            tabindex={radioTabIndex(props.route.color === color, index(), true)}
            class={`header-tier-modal__swatch header-tier-modal__swatch--${color}`}
            classList={{ 'header-tier-modal__swatch--active': props.route.color === color }}
            disabled={props.busy}
            onClick={() => {
              if (color !== props.route.color) props.onColor(color);
            }}
            onKeyDown={radioKeyDown}
          />
        )}
      </For>
    </div>
  </Field>
);

/** Deleting asks first. A route a step still sends requests to cannot be deleted. */
const RouteDelete: Component<Pick<Props, 'route' | 'inUse' | 'busy' | 'onDelete'>> = (props) => {
  const [confirming, setConfirming] = createSignal(false);
  return (
    <div class="wf-field">
      <button
        type="button"
        class="wf-text-button wf-text-button--danger"
        disabled={props.inUse || props.busy}
        aria-describedby={props.inUse ? 'wf-route-in-use' : undefined}
        onClick={() => setConfirming(true)}
      >
        <IconTrash size={14} />
        Delete route
      </button>
      <Show when={props.inUse}>
        <p class="wf-field__hint" id="wf-route-in-use">
          A step sends requests to this route. Give that step another route and save, then delete
          this one.
        </p>
      </Show>
      <Show when={confirming()}>
        <WorkflowConfirm
          title={`Delete the route "${props.route.name}"?`}
          description="Its model, its fallbacks and its parameters are deleted with it. This step goes back to the default route."
          confirmLabel="Delete route"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            props.onDelete();
          }}
        />
      </Show>
    </div>
  );
};

/** What only a custom route has: a name, a colour, and a way to delete it. */
const WorkflowRouteSettings: Component<Props> = (props) => (
  <>
    <RouteName
      route={props.route}
      routes={props.routes}
      busy={props.busy}
      onRename={props.onRename}
    />
    <RouteColor route={props.route} busy={props.busy} onColor={props.onColor} />
    <RouteDelete
      route={props.route}
      inUse={props.inUse}
      busy={props.busy}
      onDelete={props.onDelete}
    />
  </>
);

export default WorkflowRouteSettings;
