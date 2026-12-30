import { For, Show, createMemo, createSignal, type Component, type JSX } from 'solid-js';
import type {
  WorkflowDefinition,
  WorkflowIssue,
  WorkflowTraceStep,
  WorkflowWarning,
} from 'manifest-shared';
import type { AvailableModel, CustomProviderData } from '../../services/api.js';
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
import { coveredWidth, keepInView, openRequestedBranch, type OpenMenu } from './canvas-follow.js';
import { createCanvasView, type CanvasView } from './canvas-view.js';
import WorkflowCanvasControls from './WorkflowCanvasControls.js';
import WorkflowAddMenu from './WorkflowAddMenu.js';
import WorkflowEdges from './WorkflowEdges.js';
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
  models: AvailableModel[];
  customProviders: CustomProviderData[];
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

/** The flow itself, moved and scaled by the view: connectors and everything placed on it. */
const CanvasStage: Component<Props & { view: CanvasView; onOpenMenu: OpenMenu }> = (props) => {
  const label = (at: PortRef) =>
    branchActionLabel(props.definition, at, addableTypes(props.definition, at).length > 0);
  // Keyed by id so a step keeps its element (and only new steps animate in).
  const itemIds = createMemo(() => props.layout.items.map((item) => item.id));
  const itemById = (id: string) => props.layout.items.find((item) => item.id === id);
  return (
    <div class="wf-stage" style={stageStyle(props.layout, props.view)}>
      <CanvasZones layout={props.layout} />
      <WorkflowEdges
        layout={props.layout}
        traced={props.highlight.edges}
        canInsert={(at) => branchHasChoices(props.definition, at)}
        insertLabel={label}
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
                warnings={props.warnings}
                connections={props.connections}
                highlight={props.highlight}
                steps={props.steps}
                models={props.models}
                customProviders={props.customProviders}
                onSelect={props.onSelect}
                addLabel={label}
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
      models={props.models}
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
