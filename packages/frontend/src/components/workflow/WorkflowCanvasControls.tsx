import type { Component } from 'solid-js';
import type { CanvasView } from './canvas-view.js';
import { IconFit, IconMinus, IconPlus } from './icons.js';

/** Zoom out, zoom in and fit to view, at the top left of the canvas. */
const WorkflowCanvasControls: Component<{ view: CanvasView }> = (props) => (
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
    <button type="button" onClick={props.view.fitAll} aria-label="Fit to view" title="Fit to view">
      <IconFit size={14} />
    </button>
  </div>
);

export default WorkflowCanvasControls;
