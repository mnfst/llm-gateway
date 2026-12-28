import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
  type Component,
  type JSX,
} from 'solid-js';
import type { WorkflowDefinition, WorkflowIssue, WorkflowTraceStep } from 'manifest-shared';
import type { AvailableModel, CustomProviderData } from '../../services/api.js';
import {
  addableTypes,
  connectableNodes,
  type AddableNodeType,
  type PortRef,
} from '../../services/workflow-graph.js';
import type { WorkflowHighlight, WorkflowLayout } from '../../services/workflow-layout.js';
import { createCanvasView } from './canvas-view.js';
import WorkflowAddMenu from './WorkflowAddMenu.js';
import WorkflowEdges from './WorkflowEdges.js';
import WorkflowItem from './WorkflowItem.js';
import { IconFit, IconMinus, IconPlus } from './icons.js';

interface Props {
  definition: WorkflowDefinition;
  layout: WorkflowLayout;
  selectedId: string | null;
  issues: WorkflowIssue[];
  highlight: WorkflowHighlight;
  steps: WorkflowTraceStep[];
  models: AvailableModel[];
  customProviders: CustomProviderData[];
  /** Width covered by the side panel, so the flow is centred in what stays visible. */
  insetRight: number;
  /** Height covered at the bottom by the test box or its button. */
  insetBottom: number;
  onSelect: (id: string | null) => void;
  onAdd: (at: PortRef, type: AddableNodeType) => void;
  onConnect: (at: PortRef, targetId: string) => void;
  children?: JSX.Element;
}

interface MenuState {
  at: PortRef;
  x: number;
  y: number;
}

/** Opens the add-step menu for a branch, next to a point of the flow. */
type OpenMenu = (at: PortRef, flowX: number, flowY: number) => void;
type CanvasView = ReturnType<typeof createCanvasView>;

const MENU_WIDTH = 288;

/** The flow itself, moved and scaled by the view: connectors and everything placed on it. */
const CanvasStage: Component<Props & { view: CanvasView; onOpenMenu: OpenMenu }> = (props) => {
  // Keyed by id so a step keeps its element (and only new steps animate in).
  const itemIds = createMemo(() => props.layout.items.map((item) => item.id));
  const itemById = (id: string) => props.layout.items.find((item) => item.id === id);
  const pan = () => props.view.pan();
  return (
    <div
      class="wf-stage"
      style={{
        width: `${props.layout.width}px`,
        height: `${props.layout.height}px`,
        transform: `translate(${pan().x}px, ${pan().y}px) scale(${props.view.zoom()})`,
      }}
    >
      <For each={props.layout.zones}>
        {(zone) => (
          <div
            class={`wf-zone wf-zone--${zone.id}`}
            style={{ left: `${zone.x}px`, width: `${zone.width}px` }}
          >
            <span class="wf-zone__label">{zone.label}</span>
          </div>
        )}
      </For>
      <WorkflowEdges
        layout={props.layout}
        traced={props.highlight.edges}
        canInsert={(at) => addableTypes(props.definition, at).length > 0}
        onInsert={(at, edge) => props.onOpenMenu(at, edge.mid.x + 16, edge.mid.y + 12)}
      />
      <For each={itemIds()}>
        {(id) => (
          <Show when={itemById(id)}>
            {(item) => (
              <WorkflowItem
                item={item()}
                definition={props.definition}
                selectedId={props.selectedId}
                issues={props.issues}
                highlight={props.highlight}
                steps={props.steps}
                models={props.models}
                customProviders={props.customProviders}
                onSelect={props.onSelect}
                onOpenAdd={(at, target) =>
                  props.onOpenMenu(at, target.x, target.y + target.height + 8)
                }
              />
            )}
          </Show>
        )}
      </For>
    </div>
  );
};

const CanvasControls: Component<{ view: CanvasView }> = (props) => (
  <div class="wf-controls wf-overlay">
    <button
      type="button"
      onClick={() => props.view.zoomBy(1 / 1.2)}
      aria-label="Zoom out"
      title="Zoom out"
    >
      <IconMinus size={14} />
    </button>
    <button
      type="button"
      onClick={() => props.view.zoomBy(1.2)}
      aria-label="Zoom in"
      title="Zoom in"
    >
      <IconPlus size={14} />
    </button>
    <button type="button" onClick={props.view.fit} aria-label="Fit to view" title="Fit to view">
      <IconFit size={14} />
    </button>
  </div>
);

/** Keeps the flow in view: on mount, on resize, and when its shape or the selection changes. */
function keepInView(props: Props, view: CanvasView, viewport: () => HTMLElement | undefined) {
  const revealSelected = () => {
    const item = props.layout.items.find((candidate) => candidate.id === props.selectedId);
    if (item) view.reveal(item);
  };
  onMount(() => {
    view.fit();
    const element = viewport();
    if (typeof ResizeObserver === 'undefined' || !element) return;
    const observer = new ResizeObserver(() => view.fit());
    observer.observe(element);
    onCleanup(() => observer.disconnect());
  });
  // The flow is laid out automatically, so re-centre whenever its shape changes.
  createEffect(
    on(
      () => [props.layout.width, props.layout.height, props.insetBottom],
      () => {
        view.fit();
        revealSelected();
      },
      { defer: true },
    ),
  );
  // The side panel covers the right of the canvas: keep the selected step in view.
  createEffect(on(() => [props.selectedId, props.insetRight], revealSelected, { defer: true }));
}

/** The canvas: steps laid out left to right, connectors, and floating panels. */
const WorkflowCanvas: Component<Props> = (props) => {
  let viewport: HTMLDivElement | undefined;
  const [menu, setMenu] = createSignal<MenuState | null>(null);
  const view = createCanvasView({
    viewport: () => viewport,
    content: () => props.layout,
    insetRight: () => props.insetRight,
    insetBottom: () => props.insetBottom,
    onBackgroundClick: () => props.onSelect(null),
  });
  keepInView(props, view, () => viewport);

  const openMenu: OpenMenu = (at, flowX, flowY) => {
    const point = view.toScreen(flowX, flowY);
    const maxX = Math.max(8, (viewport?.clientWidth ?? MENU_WIDTH) - MENU_WIDTH - 8);
    setMenu({ at, x: Math.min(maxX, Math.max(8, point.x)), y: Math.max(8, point.y) });
  };
  /** Runs a menu choice on the branch the menu was opened for, then closes it. */
  const choose = (act: (at: PortRef) => void) => {
    const state = menu();
    if (state) act(state.at);
    setMenu(null);
  };

  return (
    <div
      ref={viewport}
      class="wf-canvas"
      classList={{ 'wf-canvas--dragging': view.dragging() }}
      style={{ '--wf-inset-right': `${props.insetRight}px` }}
      {...view.handlers}
    >
      <CanvasStage {...props} view={view} onOpenMenu={openMenu} />
      <Show when={menu()}>
        {(state) => (
          <WorkflowAddMenu
            x={state().x}
            y={state().y}
            types={addableTypes(props.definition, state().at)}
            connectable={connectableNodes(props.definition)}
            models={props.models}
            onPick={(type) => choose((at) => props.onAdd(at, type))}
            onConnect={(id) => choose((at) => props.onConnect(at, id))}
            onClose={() => setMenu(null)}
          />
        )}
      </Show>
      <CanvasControls view={view} />
      {props.children}
    </div>
  );
};

export default WorkflowCanvas;
