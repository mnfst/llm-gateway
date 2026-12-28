import { For, Show, createSignal, type Component } from 'solid-js';
import { WORKFLOW_TEMPLATES, type WorkflowIssue, type WorkflowTemplateId } from 'manifest-shared';
import { IconAlert, IconTemplate } from './icons.js';

interface Props {
  enabled: boolean;
  dirty: boolean;
  /** True once the workflow has been saved at least once. */
  saved: boolean;
  saving: boolean;
  issues: WorkflowIssue[];
  onSave: () => void;
  onDiscard: () => void;
  onToggle: () => void;
  onTemplate: (id: WorkflowTemplateId) => void;
  onIssue: (nodeId: string) => void;
}

const MAX_ISSUES_SHOWN = 3;

/** On: every request of this key goes through the saved workflow. Off: routing as usual. */
const ToolbarStatus: Component<Pick<Props, 'enabled' | 'dirty' | 'saving' | 'onToggle'>> = (
  props,
) => (
  <div class="wf-toolbar__left">
    <button
      type="button"
      class="settings-switch"
      classList={{ 'settings-switch--on': props.enabled }}
      role="switch"
      aria-checked={props.enabled}
      aria-label="Run this workflow on every request"
      disabled={props.saving}
      onClick={() => props.onToggle()}
    >
      <span class="settings-switch__track">
        <span class="settings-switch__thumb" />
      </span>
    </button>
    <span class="wf-status" classList={{ 'wf-status--on': props.enabled }}>
      <span class="wf-status__dot" />
      {props.enabled ? 'On: every request goes through it' : 'Off: requests use routing only'}
    </span>
    <Show when={props.dirty}>
      <span class="wf-status wf-status--draft">Unsaved changes</span>
    </Show>
  </div>
);

/** Ready-made workflows: picking one replaces the draft on the canvas, nothing is saved. */
const TemplateMenu: Component<Pick<Props, 'onTemplate'>> = (props) => {
  const [open, setOpen] = createSignal(false);
  const pick = (id: WorkflowTemplateId) => {
    setOpen(false);
    props.onTemplate(id);
  };
  return (
    <div class="wf-templates">
      <button
        type="button"
        class="btn btn--outline btn--sm"
        aria-haspopup="menu"
        aria-expanded={open()}
        onClick={() => setOpen(!open())}
      >
        <IconTemplate size={13} />
        Templates
      </button>
      <Show when={open()}>
        <div class="wf-templates__backdrop" onClick={() => setOpen(false)} />
        <div class="wf-menu wf-templates__menu" role="menu" aria-label="Start from a template">
          <div class="wf-menu__heading">Start from a template</div>
          <For each={[...WORKFLOW_TEMPLATES]}>
            {(template) => (
              <button
                type="button"
                role="menuitem"
                class="wf-menu__item"
                onClick={() => pick(template.id)}
              >
                <span class="wf-menu__text">
                  <span class="wf-menu__title">{template.name}</span>
                  <span class="wf-menu__hint wf-menu__hint--wrap">{template.description}</span>
                </span>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
};

const ToolbarActions: Component<Props> = (props) => (
  <div class="wf-toolbar__right">
    <TemplateMenu onTemplate={props.onTemplate} />
    <Show when={props.dirty && props.saved}>
      <button type="button" class="btn btn--ghost btn--sm" onClick={props.onDiscard}>
        Discard
      </button>
    </Show>
    <button
      type="button"
      class="btn btn--sm"
      classList={{ 'btn--primary': props.dirty, 'btn--outline': !props.dirty }}
      disabled={!props.dirty || props.saving}
      onClick={props.onSave}
    >
      {props.saving ? 'Saving…' : 'Save'}
    </button>
  </div>
);

/** What is left to finish before the workflow can run. */
const IssuesBar: Component<Pick<Props, 'issues' | 'onIssue'>> = (props) => (
  <div class="wf-issues" role="status">
    <IconAlert size={15} />
    <span class="wf-issues__label">To finish:</span>
    <For each={props.issues.slice(0, MAX_ISSUES_SHOWN)}>
      {(issue) => (
        <button type="button" class="wf-issues__item" onClick={() => props.onIssue(issue.nodeId)}>
          {issue.message}
        </button>
      )}
    </For>
    <Show when={props.issues.length > MAX_ISSUES_SHOWN}>
      <span class="wf-issues__more">+{props.issues.length - MAX_ISSUES_SHOWN} more</span>
    </Show>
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
        onToggle={props.onToggle}
      />
      <ToolbarActions {...props} />
    </header>
    <Show when={props.issues.length > 0}>
      <IssuesBar issues={props.issues} onIssue={props.onIssue} />
    </Show>
  </>
);

export default WorkflowToolbar;
