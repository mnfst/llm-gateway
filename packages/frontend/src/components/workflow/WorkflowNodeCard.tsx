import { For, Show, type Component, type JSX } from 'solid-js';
import {
  workflowPorts,
  type WorkflowNode,
  type WorkflowNodeType,
  type WorkflowTraceStep,
} from 'manifest-shared';
import {
  NODE_KIND_LABELS,
  modelStepNote,
  nodeSummary,
  stepBlocked,
  stepHeld,
  stepOutcome,
  stepTitle,
  stepWarned,
} from '../../services/workflow-display.js';
import type { LayoutItem } from '../../services/workflow-layout.js';
import { portOffset } from '../../services/workflow-metrics.js';
import { routeOfStep, type RouteCatalog } from '../../services/workflow-route-view.js';
import type { RunNames } from '../../services/workflow-run-names.js';
import { ModelAction, ModelText, modelTile } from './WorkflowModelCard.js';
import {
  IconAlert,
  IconBlock,
  IconBranch,
  IconCheck,
  IconDecision,
  IconMask,
  IconRequest,
  IconRestore,
} from './icons.js';

interface Props {
  node: WorkflowNode;
  item: LayoutItem;
  selected: boolean;
  issues: number;
  /** True when the guardrail or the decision model of the step left the account. */
  gone?: boolean;
  /** Something worth knowing about the step that does not keep the workflow from running. */
  warning?: string;
  traced: boolean;
  step?: WorkflowTraceStep;
  /** The run `step` belongs to: it tells a request held for review from a refused one. */
  steps?: WorkflowTraceStep[];
  /** The routes of the key, and what names their models. */
  catalog: RouteCatalog;
  /** What gives the run shown its names. */
  names?: RunNames;
  /** True for a Model step whose answer a step reads before it is sent. */
  checked?: boolean;
  /** The route being written, when one is. */
  busyRoute?: string | null;
  onSelect: (id: string) => void;
  /** Opens the model picker for a route. */
  onChangeModel?: (slot: string) => void;
}

const KIND_ICONS: Record<Exclude<WorkflowNodeType, 'inference'>, () => JSX.Element> = {
  start: () => <IconRequest size={18} />,
  condition: () => <IconBranch size={18} />,
  guard: () => <IconMask size={18} />,
  decision: () => <IconDecision size={18} />,
  restore: () => <IconRestore size={18} />,
  block: () => <IconBlock size={18} />,
};

/** The step's name and, under it, what it does in a few words. */
const NodeText: Component<Pick<Props, 'node' | 'catalog' | 'gone'>> = (props) => (
  <span class="wf-node__text">
    <span class="wf-node__title">{stepTitle(props.node, props.catalog)}</span>
    <span class="wf-node__summary" classList={{ 'wf-node__summary--gone': props.gone }}>
      {nodeSummary(props.node, props.catalog, props.gone)}
    </span>
  </span>
);

/** The step as a screen reader says it: its kind, its name, what it does, how it stands. */
function spokenLabel(props: Props): string {
  const parts = [
    `${NODE_KIND_LABELS[props.node.type]} step: ${stepTitle(props.node, props.catalog)}`,
    nodeSummary(props.node, props.catalog, props.gone),
  ];
  if (props.node.type === 'inference') {
    const note = modelStepNote(props.node, props.catalog, props.checked ?? false);
    if (note) parts.push(note);
  }
  if (props.issues > 0) parts.push('needs attention');
  else if (props.warning) parts.push(props.warning);
  const outcome = stepOutcome(props.step, props.steps, props.names);
  if (outcome) parts.push(`in this run: ${outcome}`);
  return parts.join(', ');
}

/** The dots connectors attach to: one in, one per output. */
const NodeHandles: Component<{ node: WorkflowNode }> = (props) => (
  <>
    <Show when={props.node.type !== 'start'}>
      <span class="wf-node__handle wf-node__handle--in" />
    </Show>
    <For each={[...workflowPorts(props.node)]}>
      {(port) => (
        <span
          class="wf-node__handle wf-node__handle--out"
          style={{ top: `${portOffset(props.node, port)}px` }}
        />
      )}
    </For>
  </>
);

/** What needs attention on a step, or how it went in the run being shown. */
const NodeStatus: Component<
  Pick<Props, 'issues' | 'warning' | 'traced' | 'step' | 'steps' | 'names'>
> = (props) => {
  const warned = () => stepWarned(props.step, props.steps);
  const blocked = () => stepBlocked(props.step, props.steps);
  return (
    <>
      <Show when={props.issues > 0 && !props.traced}>
        <span class="wf-node__badge wf-node__badge--issue" title="Needs attention">
          <IconAlert size={11} />
        </span>
      </Show>
      <Show when={props.issues === 0 && props.warning && !props.traced}>
        <span class="wf-node__badge wf-node__badge--note" title={props.warning}>
          <IconAlert size={11} />
        </span>
      </Show>
      <Show when={props.traced}>
        <span
          class="wf-node__badge wf-node__badge--ok"
          classList={{
            'wf-node__badge--warn': warned(),
            'wf-node__badge--blocked': blocked(),
          }}
        >
          <Show when={warned() || blocked()} fallback={<IconCheck size={11} />}>
            <IconAlert size={11} />
          </Show>
        </span>
      </Show>
      <Show when={stepOutcome(props.step, props.steps, props.names)}>
        {(text) => (
          <span
            class="wf-node__outcome"
            classList={{
              'wf-node__outcome--warn': warned(),
              'wf-node__outcome--blocked': blocked(),
            }}
          >
            {text()}
          </span>
        )}
      </Show>
    </>
  );
};

function box(item: LayoutItem): JSX.CSSProperties {
  return {
    left: `${item.x}px`,
    top: `${item.y}px`,
    width: `${item.width}px`,
    height: `${item.height}px`,
  };
}

/** The step itself: a button that opens its settings. */
const NodeButton: Component<Props & { slotted?: boolean }> = (props) => (
  <button
    type="button"
    class={`wf-node wf-node--${props.node.type}`}
    classList={{
      'wf-node--selected': props.selected,
      'wf-node--traced': props.traced,
      'wf-node--issue': props.issues > 0,
      'wf-node--held': stepHeld(props.step, props.steps),
      'wf-node--slotted': props.slotted,
      // The model that answers private requests: drawn in the private color.
      'wf-node--private': props.node.type === 'inference' && props.node.metadata.private === 'true',
    }}
    // A Model step is placed by the box it shares with its model button.
    style={props.slotted ? undefined : box(props.item)}
    aria-pressed={props.selected}
    aria-label={spokenLabel(props)}
    // Named in full so that closing the settings can hand the focus back to the step.
    tabindex={0}
    data-node-id={props.node.id}
    onClick={(event) => {
      event.stopPropagation();
      props.onSelect(props.node.id);
    }}
  >
    <span class="wf-node__tile">
      {props.node.type === 'inference'
        ? modelTile({ node: props.node, catalog: props.catalog })
        : KIND_ICONS[props.node.type]()}
    </span>
    <Show
      when={props.node.type === 'inference' && props.node}
      fallback={<NodeText node={props.node} catalog={props.catalog} gone={props.gone} />}
    >
      {(model) => (
        <ModelText node={model()} catalog={props.catalog} checked={props.checked ?? false} />
      )}
    </Show>
    <NodeHandles node={props.node} />
    <NodeStatus
      issues={props.issues}
      warning={props.warning}
      traced={props.traced}
      step={props.step}
      steps={props.steps}
      names={props.names}
    />
  </button>
);

/**
 * One step on the canvas. A Model step shares its place with the button that
 * changes the model of its route.
 */
const WorkflowNodeCard: Component<Props> = (props) => {
  const route = () =>
    props.node.type === 'inference' ? routeOfStep(props.node, props.catalog.routes) : undefined;
  return (
    <Show when={props.node.type === 'inference'} fallback={<NodeButton {...props} />}>
      <div class="wf-model" style={box(props.item)}>
        <NodeButton {...props} slotted />
        <Show when={props.onChangeModel && route()}>
          {(found) => (
            <ModelAction
              route={found()}
              busy={props.busyRoute === found().slot}
              onOpen={() => props.onChangeModel!(found().slot)}
            />
          )}
        </Show>
      </div>
    </Show>
  );
};

export default WorkflowNodeCard;
