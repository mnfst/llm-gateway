import { A } from '@solidjs/router';
import { For, Show, createEffect, type Component } from 'solid-js';
import type { ModelRoute, WorkflowInferenceNode } from 'manifest-shared';
import { keyLegacyRoutingPath } from '../../services/key-paths.js';
import {
  ROUTE_GONE,
  findRoute,
  routeOfStep,
  type KeyRoute,
} from '../../services/workflow-route-view.js';
import type { KeyRoutes } from '../../services/workflow-routes.js';
import RoutingDeprecationNotice from '../RoutingDeprecationNotice.jsx';
import { Field } from './WorkflowFields.js';
import { ResponseMark } from './WorkflowResponseMark.js';
import WorkflowRouteMode from './WorkflowRouteMode.js';
import { RouteFallbacks, RouteModel } from './WorkflowRouteModels.js';
import WorkflowRouteSettings from './WorkflowRouteSettings.js';

export interface InferenceProps {
  agentName: string;
  node: WorkflowInferenceNode;
  /** The routes of the key, and what changes them. */
  routes: KeyRoutes;
  /** The custom routes another step of the canvas, or a saved step, sends requests to. */
  lockedTiers: ReadonlySet<string>;
  /** True when a step reads the answer of this model before it is sent. */
  checked: boolean;
  onChange: (patch: Partial<WorkflowInferenceNode>) => void;
}

const DEFAULT_OPTION = 'default';
const NEW_OPTION = 'new';

/** What the list shows as chosen: the default route, a custom one, or nothing yet. */
function chosen(node: WorkflowInferenceNode): string {
  if (node.source === 'routing') return DEFAULT_OPTION;
  return node.tier ?? '';
}

/** The routes a step can send its requests to, and "New route…" last. */
const RouteOptions: Component<Pick<InferenceProps, 'node' | 'routes'>> = (props) => {
  const custom = () => props.routes.routes().filter((route) => route.id !== null);
  const gone = () => !!props.node.tier && !findRoute(props.routes.routes(), props.node.tier);
  return (
    <>
      <Show when={chosen(props.node) === ''}>
        <option value="" disabled>
          Choose a route
        </option>
      </Show>
      <option value={DEFAULT_OPTION}>Default route</option>
      <For each={custom()}>{(route) => <option value={route.id!}>{route.name}</option>}</For>
      <Show when={gone()}>
        <option value={props.node.tier!} disabled>
          {ROUTE_GONE}
        </option>
      </Show>
      <option value={NEW_OPTION}>New route…</option>
    </>
  );
};

/** Which route the step sends its requests to; "New route…" creates one and picks it. */
const RouteChoice: Component<InferenceProps> = (props) => {
  let list: HTMLSelectElement | undefined;
  // Set once the options are drawn, and again when the routes change: the
  // list shows the route of the step, also when it is one that cannot be picked.
  createEffect(() => {
    props.routes.routes();
    if (list) list.value = chosen(props.node);
  });
  const pick = async (select: HTMLSelectElement) => {
    const picked = select.value;
    if (picked !== NEW_OPTION) {
      props.onChange(
        picked === DEFAULT_OPTION
          ? { source: 'routing', tier: null }
          : { source: 'tier', tier: picked },
      );
      return;
    }
    // Until the route exists the list keeps showing the one the step has.
    select.value = chosen(props.node);
    const stepId = props.node.id;
    const created = await props.routes.createRoute();
    // The settings may show another step by now: that one did not ask for a route.
    if (created && props.node.id === stepId) props.onChange({ source: 'tier', tier: created.id });
  };
  return (
    <Field
      label="Route"
      for="wf-route"
      hint="A route is a model, its fallbacks and how its answers leave. Several steps can send requests to the same route."
    >
      <select
        ref={list}
        id="wf-route"
        class="select wf-select"
        disabled={props.routes.busy() === NEW_OPTION}
        onChange={(event) => void pick(event.currentTarget)}
      >
        <RouteOptions node={props.node} routes={props.routes} />
      </select>
    </Field>
  );
};

/** A key that still uses the routing being retired: where its settings are now. */
const LegacyNotice: Component<{ agentName: string }> = (props) => (
  <RoutingDeprecationNotice title="This key still uses complexity or task-specific routing.">
    Both are being retired. A request sent to the default route still goes through them first.{' '}
    <A href={keyLegacyRoutingPath(props.agentName)}>Open the former Routing page</A> to change them.
  </RoutingDeprecationNotice>
);

type PanelProps = InferenceProps & { route: KeyRoute };

/** The model of a route and its fallbacks. */
const RouteModels: Component<PanelProps> = (props) => {
  const slot = () => props.route.slot;
  const shared = () => ({
    agentName: props.agentName,
    route: props.route,
    catalog: props.routes.catalog(),
    params: props.routes.params,
    busy: props.routes.busy() === slot(),
    onPickModel: () => props.routes.pickers.openModel(slot()),
    onAddFallback: () => props.routes.pickers.openFallback(slot()),
    onFallbacks: (next: ModelRoute[]) => props.routes.setFallbacks(slot(), next),
  });
  return (
    <>
      <RouteModel {...shared()} />
      <RouteFallbacks {...shared()} />
    </>
  );
};

/** What says when the changes apply, and the button that reads the models of the providers again. */
const RouteFooter: Component<{ routes: KeyRoutes }> = (props) => (
  <>
    <p class="wf-route__hint">
      Changes to a route apply at once. Steps and branches apply when you save.
    </p>
    <button
      type="button"
      class="wf-text-button"
      disabled={props.routes.refreshing()}
      onClick={() => void props.routes.refreshModels()}
    >
      {props.routes.refreshing() ? 'Refreshing models…' : 'Refresh models'}
    </button>
  </>
);

/** Everything a route holds. Each change is written at once. */
const RoutePanel: Component<PanelProps> = (props) => {
  const slot = () => props.route.slot;
  const busy = () => props.routes.busy() === slot();
  const pickers = () => props.routes.pickers;
  const remove = async () => {
    const stepId = props.node.id;
    const deleted = await props.routes.deleteRoute(slot());
    if (deleted && props.node.id === stepId) props.onChange({ source: 'routing', tier: null });
  };
  return (
    <section class="wf-route" aria-label={`Route: ${props.route.name}`}>
      <RouteModels {...props} />
      <WorkflowRouteMode
        route={props.route}
        catalog={props.routes.catalog()}
        checked={props.checked}
        busy={busy()}
        onMode={(mode) => void props.routes.setResponseMode(slot(), mode)}
        onReplace={(position) =>
          position === 'primary'
            ? pickers().openModel(slot(), true)
            : pickers().openFallback(slot(), position)
        }
      />
      <Show when={props.route.id !== null}>
        <WorkflowRouteSettings
          route={props.route}
          routes={props.routes.routes()}
          inUse={props.lockedTiers.has(slot())}
          busy={busy()}
          onRename={(name) => void props.routes.updateRoute(slot(), { name })}
          onColor={(badge_color) => void props.routes.updateRoute(slot(), { badge_color })}
          onDelete={() => void remove()}
        />
      </Show>
      <RouteFooter routes={props.routes} />
    </section>
  );
};

/** Settings of a Model step: its route, then what the route holds. */
export const WorkflowInferenceForm: Component<InferenceProps> = (props) => {
  const route = () => routeOfStep(props.node, props.routes.routes());
  return (
    <>
      <RouteChoice {...props} />
      <Show when={props.node.source === 'routing' && props.routes.legacy()}>
        <LegacyNotice agentName={props.agentName} />
      </Show>
      <Show when={route()}>{(found) => <RoutePanel {...props} route={found()} />}</Show>
      <ResponseMark node={props.node} onChange={props.onChange} />
    </>
  );
};
