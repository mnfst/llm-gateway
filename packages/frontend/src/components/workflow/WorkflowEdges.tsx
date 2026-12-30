import { For, Show, type Component } from 'solid-js';
import type { PortRef } from '../../services/workflow-graph.js';
import type { LayoutEdge, WorkflowLayout } from '../../services/workflow-layout.js';
import { IconPlus } from './icons.js';

interface Props {
  layout: WorkflowLayout;
  traced: Set<string>;
  /** Whether the branch an edge belongs to can take a step or be sent elsewhere. */
  canInsert: (at: PortRef) => boolean;
  /** What the "+" of a branch does, said in full: "Add a step after Mask personal data". */
  insertLabel: (at: PortRef) => string;
  /** Opens the "add a step" menu for the branch an edge belongs to. */
  onInsert: (at: PortRef, edge: LayoutEdge) => void;
}

/** The branch a Decision step takes on "yes": drawn in the colour of a match. */
const POSITIVE_PORT = 'yes';

const Arrow: Component<{ id: string; traced?: boolean }> = (props) => (
  <marker id={props.id} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7">
    <path d="M1 1 L7 4 L1 7" class="wf-arrow" classList={{ 'wf-arrow--traced': props.traced }} />
  </marker>
);

/** The lines themselves, drawn under the steps. */
export const EdgeLines: Component<Pick<Props, 'layout' | 'traced'>> = (props) => (
  <svg class="wf-edges" width={props.layout.width} height={props.layout.height} aria-hidden="true">
    <defs>
      <Arrow id="wf-arrow" />
      <Arrow id="wf-arrow-traced" traced />
    </defs>
    <For each={props.layout.edges}>
      {(edge) => (
        <path
          d={edge.path}
          class={`wf-edge wf-edge--${edge.kind}`}
          classList={{ 'wf-edge--traced': props.traced.has(edge.id) }}
          marker-end={
            edge.kind === 'open'
              ? undefined
              : `url(#${props.traced.has(edge.id) ? 'wf-arrow-traced' : 'wf-arrow'})`
          }
        />
      )}
    </For>
  </svg>
);

/** Branch name next to its source, and the "+" that inserts a step on the branch. */
const EdgeExtras: Component<{
  edge: LayoutEdge;
  traced: boolean;
  insertable: boolean;
  insertLabel: Props['insertLabel'];
  onInsert: Props['onInsert'];
}> = (props) => {
  const at = (): PortRef => ({ nodeId: props.edge.from, port: props.edge.port! });
  return (
    <>
      <Show when={props.edge.label}>
        {/* Read with the step it leaves: its name is in the label of the "+" and of the step. */}
        <span
          class="wf-edge-label"
          classList={{
            'wf-edge-label--positive': props.edge.port === POSITIVE_PORT,
            'wf-edge-label--traced': props.traced,
          }}
          style={{ left: `${props.edge.sx + 12}px`, top: `${props.edge.sy}px` }}
          title={props.edge.label ?? undefined}
          aria-hidden="true"
        >
          {props.edge.label}
        </span>
      </Show>
      <Show when={props.insertable && props.edge.port}>
        <button
          type="button"
          class="wf-edge-add"
          style={{ left: `${props.edge.mid.x}px`, top: `${props.edge.mid.y}px` }}
          aria-label={props.insertLabel(at())}
          aria-haspopup="menu"
          title={props.insertLabel(at())}
          onClick={(event) => {
            event.stopPropagation();
            props.onInsert(at(), props.edge);
          }}
        >
          <IconPlus size={12} />
        </button>
      </Show>
    </>
  );
};

/**
 * The names of the branches and the "+" that inserts a step. They are written
 * after the steps: the page then reads each step before what can be added to it.
 */
export const EdgeControls: Component<Omit<Props, 'traced'> & { traced: Set<string> }> = (props) => (
  <For each={props.layout.edges}>
    {(edge) => (
      <EdgeExtras
        edge={edge}
        traced={props.traced.has(edge.id)}
        insertable={
          edge.kind !== 'open' &&
          edge.port !== null &&
          props.canInsert({ nodeId: edge.from, port: edge.port })
        }
        insertLabel={props.insertLabel}
        onInsert={props.onInsert}
      />
    )}
  </For>
);
