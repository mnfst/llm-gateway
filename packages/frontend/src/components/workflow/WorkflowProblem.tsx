import { Show, type Component } from 'solid-js';
import { IconAlert } from './icons.js';

interface Props {
  /** Why the saved workflow cannot run at all; nothing is shown without one. */
  problem?: string;
  /** A workflow that is on and cannot run stops every request of the key. */
  enabled: boolean;
}

/** Above the canvas: the saved workflow cannot run, and what that does to the key's requests. */
const WorkflowProblem: Component<Props> = (props) => (
  <Show when={props.problem}>
    <div class="wf-issues" role="alert">
      <IconAlert size={15} />
      <span class="wf-issues__label">This workflow cannot run.</span>
      <span>{props.problem}</span>
      <Show when={props.enabled}>
        <span>Until then, every request of this key is refused.</span>
      </Show>
    </div>
  </Show>
);

export default WorkflowProblem;
