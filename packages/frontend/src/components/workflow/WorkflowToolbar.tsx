import { For, Show, createSignal, type Component } from 'solid-js';
import type { WorkflowIssue, WorkflowTemplateId, WorkflowWarning } from 'manifest-shared';
import WorkflowTemplateMenu from './WorkflowTemplateMenu.js';
import { IconAlert } from './icons.js';

interface Props {
  enabled: boolean;
  dirty: boolean;
  /** True once the workflow has been saved at least once. */
  saved: boolean;
  saving: boolean;
  /** True while the workflow of the key is on its way: nothing can be saved or switched. */
  loading: boolean;
  issues: WorkflowIssue[];
  warnings: WorkflowWarning[];
  onSave: () => void;
  onSaveAndEnable: () => void;
  onDiscard: () => void;
  onToggle: () => void;
  onTemplate: (id: WorkflowTemplateId) => void;
  onIssue: (issue: WorkflowIssue) => void;
  onWarning: (nodeId: string) => void;
}

const MAX_ISSUES_SHOWN = 3;

/** What the switch stands for: the saved workflow, never the changes still on the canvas. */
function statusText(enabled: boolean, dirty: boolean): string {
  if (!enabled) return 'Off: requests use routing only';
  return dirty ? 'On: requests go through the saved version' : 'On: every request goes through it';
}

/** On: every request of this key goes through the saved workflow. Off: routing as usual. */
const ToolbarStatus: Component<
  Pick<Props, 'enabled' | 'dirty' | 'saving' | 'loading' | 'onToggle'>
> = (props) => (
  <div class="wf-toolbar__left">
    <button
      type="button"
      class="settings-switch"
      classList={{ 'settings-switch--on': props.enabled }}
      role="switch"
      aria-checked={props.enabled}
      aria-label="Run the saved workflow on every request"
      disabled={props.saving || props.loading}
      onClick={() => props.onToggle()}
    >
      <span class="settings-switch__track">
        <span class="settings-switch__thumb" />
      </span>
    </button>
    <span class="wf-status" classList={{ 'wf-status--on': props.enabled }}>
      <span class="wf-status__dot" />
      {statusText(props.enabled, props.dirty)}
    </span>
    <Show when={props.dirty}>
      <span class="wf-status wf-status--draft">Unsaved changes</span>
    </Show>
  </div>
);

/** Save keeps the switch where it is; while it is off, one button saves and switches on. */
const ToolbarActions: Component<Props> = (props) => {
  const idle = () => !props.saving && !props.loading;
  const offer = () => props.dirty && !props.enabled;
  return (
    <div class="wf-toolbar__right">
      <WorkflowTemplateMenu disabled={!idle()} onTemplate={props.onTemplate} />
      <Show when={props.dirty && props.saved}>
        <button type="button" class="btn btn--ghost btn--sm" onClick={props.onDiscard}>
          Discard
        </button>
      </Show>
      <button
        type="button"
        class="btn btn--sm"
        classList={{
          'btn--primary': props.dirty && props.enabled,
          'btn--outline': !props.dirty || !props.enabled,
        }}
        disabled={!props.dirty || !idle()}
        onClick={props.onSave}
      >
        {props.saving ? 'Saving…' : 'Save'}
      </button>
      <Show when={offer()}>
        <button
          type="button"
          class="btn btn--primary btn--sm"
          disabled={!idle()}
          onClick={props.onSaveAndEnable}
        >
          Save and switch on
        </button>
      </Show>
    </div>
  );
};

/** What is left to finish before the workflow can run. Each line opens where to fix it. */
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

/** What is worth knowing and does not keep the workflow from running. */
const NotesBar: Component<Pick<Props, 'warnings' | 'onWarning'>> = (props) => (
  <div class="wf-issues wf-issues--note" role="status">
    <IconAlert size={15} />
    <span class="wf-issues__label">Worth a look:</span>
    <For each={props.warnings}>
      {(warning) => (
        <button
          type="button"
          class="wf-issues__item"
          onClick={() => props.onWarning(warning.nodeId)}
        >
          {warning.message}
        </button>
      )}
    </For>
  </div>
);

/** Status and Save above the canvas, plus what is left to finish. */
const WorkflowToolbar: Component<Props> = (props) => (
  <>
    <header class="wf-toolbar">
      <ToolbarStatus
        enabled={props.enabled}
        dirty={props.dirty}
        saving={props.saving}
        loading={props.loading}
        onToggle={props.onToggle}
      />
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
