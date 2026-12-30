import { For, Show, createSignal, type Component } from 'solid-js';
import type { WorkflowIssue, WorkflowWarning } from 'manifest-shared';
import { plural } from '../../services/workflow-run-display.js';
import WorkflowConfirm from './WorkflowConfirm.js';
import { IconAlert } from './icons.js';

interface Props {
  dirty: boolean;
  /** True once the steps of the key were saved: its requests follow them. */
  saved: boolean;
  saving: boolean;
  /** True while the steps of the key are on their way: nothing can be saved. */
  loading: boolean;
  issues: WorkflowIssue[];
  warnings: WorkflowWarning[];
  onSave: () => void;
  onDiscard: () => void;
  /** Deletes the saved steps. Asked for confirmation here first. */
  onReset: () => void;
  onIssue: (issue: WorkflowIssue) => void;
  onWarning: (nodeId: string) => void;
}

const MAX_ISSUES_SHOWN = 3;

/** What the requests of the key do right now, whatever is on the canvas. */
function liveText(props: Pick<Props, 'dirty' | 'saved'>): string {
  if (props.dirty) {
    return props.saved
      ? 'Requests follow the saved steps until you save.'
      : 'Nothing is saved yet: requests use the routes of this key as before.';
  }
  return props.saved
    ? 'Saved: every request of this key follows these steps.'
    : 'Nothing saved yet: this is how the requests of this key are routed today.';
}

/** Where the canvas stands: what is live, what waits for Save, what keeps it from being saved. */
const ToolbarStatus: Component<Pick<Props, 'dirty' | 'saved' | 'issues'>> = (props) => (
  <div class="wf-toolbar__left">
    <span class="wf-status" classList={{ 'wf-status--on': props.saved && !props.dirty }}>
      <span class="wf-status__dot" />
      {liveText(props)}
    </span>
    <Show when={props.dirty}>
      <span class="wf-status wf-status--draft">Unsaved changes</span>
    </Show>
    <Show when={props.issues.length > 0}>
      <span class="wf-status wf-status--draft">
        {plural(props.issues.length, 'thing')} to finish before you can save
      </span>
    </Show>
  </div>
);

const RESET_DESC =
  'The saved steps are deleted. Requests go back to the default route, and to the custom routes ' +
  'that are on. The routes, their models and their fallbacks are kept.';

/** Reset asks first; Save is off until the canvas changed and has nothing left to finish. */
const ToolbarActions: Component<Props> = (props) => {
  const [confirming, setConfirming] = createSignal(false);
  const idle = () => !props.saving && !props.loading;
  const canSave = () => props.dirty && props.issues.length === 0 && idle();
  return (
    <div class="wf-toolbar__right">
      <Show when={props.saved}>
        <button
          type="button"
          class="btn btn--ghost btn--sm"
          disabled={!idle()}
          onClick={() => setConfirming(true)}
        >
          Reset
        </button>
      </Show>
      <Show when={props.dirty}>
        <button type="button" class="btn btn--ghost btn--sm" onClick={props.onDiscard}>
          Discard
        </button>
      </Show>
      <button
        type="button"
        class="btn btn--sm"
        classList={{ 'btn--primary': canSave(), 'btn--outline': !canSave() }}
        disabled={!canSave()}
        onClick={props.onSave}
      >
        {props.saving ? 'Saving…' : 'Save'}
      </button>
      <Show when={confirming()}>
        <WorkflowConfirm
          title="Reset the routing of this key?"
          description={RESET_DESC}
          confirmLabel="Reset"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            props.onReset();
          }}
        />
      </Show>
    </div>
  );
};

/** What is left to finish before the steps can be saved. Each line opens where to fix it. */
const IssuesBar: Component<Pick<Props, 'issues' | 'onIssue'>> = (props) => {
  const [all, setAll] = createSignal(false);
  const shown = () => (all() ? props.issues : props.issues.slice(0, MAX_ISSUES_SHOWN));
  const hidden = () => props.issues.length - MAX_ISSUES_SHOWN;
  return (
    <div class="wf-issues" role="status">
      <IconAlert size={15} />
      <span class="wf-issues__label">To finish:</span>
      <For each={shown()}>
        {(issue) => (
          <button type="button" class="wf-issues__item" onClick={() => props.onIssue(issue)}>
            {issue.message}
          </button>
        )}
      </For>
      <Show when={hidden() > 0}>
        <button
          type="button"
          class="wf-issues__more"
          aria-expanded={all()}
          onClick={() => setAll(!all())}
        >
          {all() ? 'Show less' : `+${hidden()} more`}
        </button>
      </Show>
    </div>
  );
};

/** What is worth knowing and does not keep the steps from being saved. */
const NotesBar: Component<Pick<Props, 'warnings' | 'onWarning'>> = (props) => (
  <div class="wf-issues wf-issues--note" role="status">
    <IconAlert size={15} />
    <span class="wf-issues__label">Worth a look:</span>
    <For each={props.warnings}>
      {(warning, index) => (
        <span class="wf-issues__note">
          <span id={`wf-note-${index()}`}>{warning.message}</span>
          {/* Named apart from the note: a note may read like an action of its own. */}
          <button
            type="button"
            class="wf-issues__item"
            aria-describedby={`wf-note-${index()}`}
            onClick={() => props.onWarning(warning.nodeId)}
          >
            Show the step
          </button>
        </span>
      )}
    </For>
  </div>
);

/** Status and Save above the canvas, plus what is left to finish. */
const WorkflowToolbar: Component<Props> = (props) => (
  <>
    <header class="wf-toolbar">
      <ToolbarStatus dirty={props.dirty} saved={props.saved} issues={props.issues} />
      <ToolbarActions {...props} />
    </header>
    <Show when={props.issues.length > 0}>
      <IssuesBar issues={props.issues} onIssue={props.onIssue} />
    </Show>
    <Show when={props.warnings.length > 0}>
      <NotesBar warnings={props.warnings} onWarning={props.onWarning} />
    </Show>
  </>
);

export default WorkflowToolbar;
