import { Show, type Component } from 'solid-js';
import type { WorkflowUndo } from '../../services/workflow-editor.js';
import { IconClose } from './icons.js';

interface Props {
  notice: WorkflowUndo | null;
  onUndo: () => void;
  onDismiss: () => void;
}

/** Says what the last change took off the canvas, and takes it back. */
const WorkflowUndoBar: Component<Props> = (props) => (
  <Show when={props.notice}>
    {(notice) => (
      <div class="wf-undo wf-overlay" role="status">
        <span class="wf-undo__text">{notice().message}</span>
        <button type="button" class="btn btn--outline btn--sm" onClick={() => props.onUndo()}>
          Undo
        </button>
        <button
          type="button"
          class="wf-icon-button"
          aria-label="Dismiss"
          onClick={() => props.onDismiss()}
        >
          <IconClose size={14} />
        </button>
      </div>
    )}
  </Show>
);

export default WorkflowUndoBar;
