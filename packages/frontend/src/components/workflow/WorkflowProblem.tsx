import { Show, type Component } from 'solid-js';
import { IconAlert } from './icons.js';

interface Props {
  /** Why the saved steps cannot run at all; nothing is shown without one. */
  problem?: string;
}

/**
 * Above the canvas: the saved steps cannot run, and what that does to the
 * requests of the key. Saved steps always apply, so every request is refused
 * until they are saved again.
 */
const WorkflowProblem: Component<Props> = (props) => (
  <Show when={props.problem}>
    <div class="wf-issues" role="alert">
      <IconAlert size={15} />
      <span class="wf-issues__label">The saved steps cannot run.</span>
      <span>{props.problem}</span>
      <span>
        Until the steps on the canvas are saved, or the routing is reset, every request of this key
        is refused.
      </span>
    </div>
  </Show>
);

export default WorkflowProblem;
