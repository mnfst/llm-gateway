import { Match, Switch, type Component, type JSX } from 'solid-js';
import type {
  WorkflowDefinition,
  WorkflowIssue,
  WorkflowTraceStep,
  WorkflowWarning,
} from 'manifest-shared';
import type { AvailableModel, CustomProviderData } from '../../services/api.js';
import {
  stepConnectionGone,
  type WorkflowConnections,
} from '../../services/workflow-connections.js';
import type { PortRef } from '../../services/workflow-graph.js';
import { END_ID, type LayoutItem, type WorkflowHighlight } from '../../services/workflow-layout.js';
import WorkflowNodeCard from './WorkflowNodeCard.js';
import { IconPlus, IconResponse } from './icons.js';

interface Props {
  item: LayoutItem;
  definition: WorkflowDefinition;
  selectedId: string | null;
  issues: WorkflowIssue[];
  warnings: WorkflowWarning[];
  connections: WorkflowConnections;
  highlight: WorkflowHighlight;
  steps: WorkflowTraceStep[];
  models: AvailableModel[];
  customProviders: CustomProviderData[];
  onSelect: (id: string | null) => void;
  /** What the "Add step" of an open branch does, said in full. */
  addLabel: (at: PortRef) => string;
  onOpenAdd: (at: PortRef, item: LayoutItem) => void;
}

function box(item: LayoutItem): JSX.CSSProperties {
  return {
    left: `${item.x}px`,
    top: `${item.y}px`,
    width: `${item.width}px`,
    height: `${item.height}px`,
  };
}

/** Stands for a branch that leads nowhere yet. */
const AddPlaceholder: Component<{ item: LayoutItem; label: string; onOpen: () => void }> = (
  props,
) => (
  <button
    type="button"
    class="wf-add"
    style={box(props.item)}
    aria-label={props.label}
    aria-haspopup="menu"
    data-branch={`${props.item.parent?.nodeId}:${props.item.parent?.port}`}
    onClick={(event) => {
      event.stopPropagation();
      props.onOpen();
    }}
  >
    <IconPlus size={14} />
    Add step
  </button>
);

/** One thing placed on the canvas: a step, an open branch or the response. */
const WorkflowItem: Component<Props> = (props) => {
  const node = () => props.definition.nodes.find((n) => n.id === props.item.id);
  return (
    <Switch>
      <Match when={props.item.kind === 'node' && node()}>
        {(found) => (
          <WorkflowNodeCard
            node={found()}
            item={props.item}
            selected={props.selectedId === props.item.id}
            issues={props.issues.filter((i) => i.nodeId === props.item.id).length}
            gone={stepConnectionGone(found(), props.connections)}
            warning={props.warnings.find((w) => w.nodeId === props.item.id)?.message}
            traced={props.highlight.nodes.has(props.item.id)}
            step={props.steps.find((s) => s.nodeId === props.item.id)}
            steps={props.steps}
            models={props.models}
            customProviders={props.customProviders}
            onSelect={props.onSelect}
          />
        )}
      </Match>
      <Match when={props.item.kind === 'add' && props.item.parent}>
        {(parent) => (
          <AddPlaceholder
            item={props.item}
            label={props.addLabel(parent())}
            onOpen={() => props.onOpenAdd(parent(), props.item)}
          />
        )}
      </Match>
      <Match when={props.item.kind === 'end'}>
        <div
          class="wf-end"
          classList={{ 'wf-end--traced': props.highlight.nodes.has(END_ID) }}
          style={box(props.item)}
        >
          <IconResponse size={15} />
          Response
        </div>
      </Match>
    </Switch>
  );
};

export default WorkflowItem;
