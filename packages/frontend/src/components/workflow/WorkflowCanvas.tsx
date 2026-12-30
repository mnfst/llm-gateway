import { For, Show, createMemo, createSignal, type Component, type JSX } from 'solid-js';
import type {
  WorkflowDefinition,
  WorkflowIssue,
  WorkflowTraceStep,
  WorkflowWarning,
} from 'manifest-shared';
import type { WorkflowConnections } from '../../services/workflow-connections.js';
import { branchActionLabel } from '../../services/workflow-display.js';
import {
  addableTypes,
  atStepLimit,
  canDisconnect,
  connectableNodes,
  type AddableNodeType,
  type PortRef,
} from '../../services/workflow-graph.js';
import type { WorkflowHighlight, WorkflowLayout } from '../../services/workflow-layout.js';
import { stepOrder, type RouteCatalog } from '../../services/workflow-route-view.js';
import type { RunNames } from '../../services/workflow-run-names.js';
import { coveredWidth, keepInView, openRequestedBranch, type OpenMenu } from './canvas-follow.js';
import { createCanvasView, type CanvasView } from './canvas-view.js';
import WorkflowCanvasControls from './WorkflowCanvasControls.js';
import WorkflowAddMenu from './WorkflowAddMenu.js';
import { EdgeControls, EdgeLines } from './WorkflowEdges.js';
import WorkflowItem from './WorkflowItem.js';

interface Props {
  definition: WorkflowDefinition;
  layout: WorkflowLayout;
  selectedId: string | null;
  issues: WorkflowIssue[];
  warnings: WorkflowWarning[];
  connections: WorkflowConnections;
  highlight: WorkflowHighlight;
  steps: WorkflowTraceStep[];
  /** The routes of the key, and what names their models. */
  catalog: RouteCatalog;
  /** What gives the run shown its names. */
  names?: RunNames;
  /** The route being written, when one is. */
  busyRoute?: string | null;
  /** Width of the side panel, 0 when it is closed. It sits at the right edge of the window. */
  panelWidth: number;
  /** Height covered at the bottom by the test box or its button. */
  insetBottom: number;
  /** An open branch whose menu must open: set by the "To finish" bar. A new object each time. */
  openBranch?: PortRef | null;
  onSelect: (id: string | null) => void;
  onAdd: (at: PortRef, type: AddableNodeType) => void;
  onConnect: (at: PortRef, targetId: string) => void;
  onDisconnect: (at: PortRef) => void;
  /** Opens the model picker for a route. */
  onChangeModel?: (slot: string) => void;
  children?: JSX.Element;
}

interface MenuState {
  at: PortRef;
  x: number;
  y: number;
  /** Height of the canvas when the menu opened. */
  canvasHeight: number;
}

const MENU_WIDTH = 288;

/** A menu next to a point of the canvas, kept inside its left and right edges. */
function menuAt(
  at: PortRef,
  point: { x: number; y: number },
  viewport: HTMLElement | undefined,
): MenuState {
  const maxX = Math.max(8, (viewport?.clientWidth ?? MENU_WIDTH) - MENU_WIDTH - 8);
  return {
    at,
    x: Math.min(maxX, Math.max(8, point.x)),
    y: Math.max(8, point.y),
    canvasHeight: viewport?.clientHeight ?? 0,
  };
}

/** True when a branch has something to offer: a step to add, a step to go to, or a cut. */
function branchHasChoices(definition: WorkflowDefinition, at: PortRef): boolean {
  return (
    addableTypes(definition, at).length > 0 ||
    connectableNodes(definition, at).length > 0 ||
    canDisconnect(definition, at)
  );
}

/** The size of the flow, and where the view has moved and scaled it. */
function stageStyle(layout: WorkflowLayout, view: CanvasView): JSX.CSSProperties {
  const pan = view.pan();
  return {
    width: `${layout.width}px`,
    height: `${layout.height}px`,
    transform: `translate(${pan.x}px, ${pan.y}px) scale(${view.zoom()})`,
  };
}

/** The bands behind the steps: before the model, the model, its answer. */
const CanvasZones: Component<{ layout: WorkflowLayout }> = (props) => (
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
);

type StageProps = Props & { view: CanvasView; onOpenMenu: OpenMenu };

/** Says what the "+" of a branch does, or why it does nothing. */
const addLabelOf = (props: Props) => (at: PortRef) =>
  branchActionLabel(props.definition, at, addableTypes(props.definition, at).length > 0);

/** The steps and the open branches, in the order the keyboard goes through them. */
const StageItems: Component<StageProps> = (props) => {
  const ids = (open: boolean) =>
    props.layout.items.filter((item) => (item.kind === 'add') === open).map((item) => item.id);
  // Keyed by id so a step keeps its element (and only new steps animate in).
  // The open branches come after the steps, like the "+" of the connectors.
  const itemIds = createMemo(() => [...stepOrder(props.definition, ids(false)), ...ids(true)]);
  const itemById = (id: string) => props.layout.items.find((item) => item.id === id);
  return (
    <For each={itemIds()}>
      {(id) => (
        <Show when={itemById(id)}>
          {(item) => (
            <WorkflowItem
              item={item()}
              definition={props.definition}
              selectedId={props.selectedId}
              issues={props.issues}
              warnings={props.warnings}
              connections={props.connections}
              highlight={props.highlight}
              steps={props.steps}
              catalog={props.catalog}
              names={props.names}
              busyRoute={props.busyRoute}
              onSelect={props.onSelect}
              onChangeModel={props.onChangeModel}
              addLabel={addLabelOf(props)}
              onOpenAdd={(at, target) =>
                props.onOpenMenu(at, target.x, target.y + target.height + 8)
              }
            />
          )}
        </Show>
      )}
    </For>
  );
};

/** The flow itself, moved and scaled by the view: connectors and everything placed on it. */
const CanvasStage: Component<StageProps> = (props) => (
  <div class="wf-stage" style={stageStyle(props.layout, props.view)}>
    <CanvasZones layout={props.layout} />
    <EdgeLines layout={props.layout} traced={props.highlight.edges} />
    <StageItems {...props} />
    {/* After the steps in the page: the button of a step comes before the "+" of its connector. */}
    <EdgeControls
      layout={props.layout}
      traced={props.highlight.edges}
      canInsert={(at) => branchHasChoices(props.definition, at)}
      insertLabel={addLabelOf(props)}
      onInsert={(at, edge) => props.onOpenMenu(at, edge.mid.x + 16, edge.mid.y + 12)}
    />
  </div>
);

interface MenuProps extends Props {
  state: MenuState;
  onClose: () => void;
}

/** The menu of one branch, wired to the changes it can make. */
const BranchMenu: Component<MenuProps> = (props) => {
  /** Runs a choice on the branch the menu was opened for, then closes it. */
  const choose = (act: (at: PortRef) => void) => {
    act(props.state.at);
    props.onClose();
  };
  return (
    <WorkflowAddMenu
      x={props.state.x}
      y={props.state.y}
      canvasHeight={props.state.canvasHeight}
      types={addableTypes(props.definition, props.state.at)}
      targets={connectableNodes(props.definition, props.state.at)}
      canDisconnect={canDisconnect(props.definition, props.state.at)}
      full={atStepLimit(props.definition)}
      catalog={props.catalog}
      onPick={(type) => choose((at) => props.onAdd(at, type))}
      onConnect={(id) => choose((at) => props.onConnect(at, id))}
      onDisconnect={() => choose(props.onDisconnect)}
      onClose={props.onClose}
    />
  );
};

/** The canvas: steps laid out left to right, connectors, and floating panels. */
const WorkflowCanvas: Component<Props> = (props) => {
  let viewport: HTMLDivElement | undefined;
  const [menu, setMenu] = createSignal<MenuState | null>(null);
  const [resized, setResized] = createSignal(0);
  /** What the side panel covers of the canvas, measured again when either changes size. */
  const insetRight = () => {
    resized();
    return coveredWidth(props.panelWidth, viewport);
  };
  const view = createCanvasView({
    viewport: () => viewport,
    content: () => props.layout,
    insetRight,
    insetBottom: () => props.insetBottom,
    onBackgroundClick: () => props.onSelect(null),
  });
  const openMenu: OpenMenu = (at, flowX, flowY) =>
    setMenu(menuAt(at, view.toScreen(flowX, flowY), viewport));
  keepInView(
    props,
    view,
    () => viewport,
    () => setResized((count) => count + 1),
  );
  openRequestedBranch(props, view, openMenu);

  return (
    <div
      ref={viewport}
      class="wf-canvas"
      classList={{ 'wf-canvas--dragging': view.dragging() }}
      style={{ '--wf-inset-right': `${insetRight()}px` }}
      {...view.handlers}
    >
      <CanvasStage {...props} view={view} onOpenMenu={openMenu} />
      <Show when={menu()}>
        {(state) => <BranchMenu {...props} state={state()} onClose={() => setMenu(null)} />}
      </Show>
      <WorkflowCanvasControls view={view} />
      {props.children}
    </div>
  );
};

export default WorkflowCanvas;
