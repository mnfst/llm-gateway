import { createEffect, createMemo, on, onCleanup, onMount } from 'solid-js';
import type { PortRef } from '../../services/workflow-graph.js';
import type { WorkflowLayout } from '../../services/workflow-layout.js';
import type { CanvasView } from './canvas-view.js';

/** What makes the canvas move by itself: its size, the side panel, the selection, a branch to open. */

/** Opens the add-step menu for a branch, next to a point of the flow. */
export type OpenMenu = (at: PortRef, flowX: number, flowY: number) => void;

interface FollowProps {
  layout: WorkflowLayout;
  selectedId: string | null;
  panelWidth: number;
  insetBottom: number;
  openBranch?: PortRef | null;
}

/**
 * How much of the canvas the side panel covers. The panel is fixed to the
 * right edge of the window, the canvas ends before it: only the overlap counts.
 */
export function coveredWidth(panelWidth: number, viewport: HTMLElement | undefined): number {
  if (panelWidth <= 0 || !viewport) return 0;
  const gap = window.innerWidth - viewport.getBoundingClientRect().right;
  return Math.max(0, Math.min(viewport.clientWidth, panelWidth - Math.max(0, gap)));
}

/** Keeps the flow in view: on mount, on resize, and when its shape or the selection changes. */
export function keepInView(
  props: FollowProps,
  view: CanvasView,
  viewport: () => HTMLElement | undefined,
  onResize: () => void,
) {
  const revealSelected = () => {
    const item = props.layout.items.find((candidate) => candidate.id === props.selectedId);
    if (item) view.reveal(item);
  };
  onMount(() => {
    view.fit();
    const element = viewport();
    if (typeof ResizeObserver === 'undefined' || !element) return;
    const observer = new ResizeObserver(() => {
      onResize();
      view.fit();
    });
    observer.observe(element);
    onCleanup(() => observer.disconnect());
  });
  // The flow is laid out automatically, so re-centre when its shape changes. A change
  // that leaves the shape alone (a step renamed) leaves the canvas where it was moved to.
  const shape = createMemo(
    () => `${props.layout.width}x${props.layout.height}-${props.insetBottom}`,
  );
  createEffect(
    on(
      shape,
      () => {
        view.fit();
        revealSelected();
      },
      { defer: true },
    ),
  );
  // The side panel covers the right of the canvas: keep the selected step in view.
  createEffect(on(() => [props.selectedId, props.panelWidth], revealSelected, { defer: true }));
}

/** Opens the menu of an open branch the "To finish" bar pointed at, once it is in view. */
export function openRequestedBranch(props: FollowProps, view: CanvasView, openMenu: OpenMenu) {
  createEffect(
    on(
      () => props.openBranch,
      (at) => {
        const item = props.layout.items.find(
          (candidate) =>
            candidate.kind === 'add' &&
            candidate.parent?.nodeId === at?.nodeId &&
            candidate.parent?.port === at?.port,
        );
        if (!at || !item) return;
        view.reveal(item);
        openMenu(at, item.x, item.y + item.height + 8);
      },
      { defer: true },
    ),
  );
}
