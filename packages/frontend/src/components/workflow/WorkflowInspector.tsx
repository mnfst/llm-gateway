import { type Component, For, type JSX, Show, createEffect, onCleanup, onMount } from 'solid-js';
import { Portal } from 'solid-js/web';
import {
  WORKFLOW_LIMITS,
  workflowPorts,
  type WorkflowIssue,
  type WorkflowNode,
  type WorkflowWarning,
} from 'manifest-shared';
import type { CustomProviderData } from '../../services/api.js';
import { useFocusTrap } from '../../services/use-focus-trap.js';
import { NODE_KIND_LABELS, nodeKindHint } from '../../services/workflow-display.js';
import { routeIcon } from './RouteLabel.js';
import { Field } from './WorkflowFields.js';
import WorkflowInspectorForm, { type InspectorFormProps } from './WorkflowInspectorForm.js';
import {
  IconAlert,
  IconBlock,
  IconBranch,
  IconClose,
  IconDecision,
  IconMask,
  IconModel,
  IconRequest,
  IconRestore,
  IconSwap,
  IconTrash,
} from './icons.js';

interface Props extends InspectorFormProps {
  issues: WorkflowIssue[];
  /** What is worth knowing about the step and does not keep the workflow from running. */
  warnings?: WorkflowWarning[];
  /** True while the canvas holds changes that were not saved. */
  dirty: boolean;
  saving: boolean;
  /** True while a dialog is open above the drawer: Escape is for that one. */
  suspended?: boolean;
  onSwap: () => void;
  onDelete: () => void;
  onClose: () => void;
  onSave: () => void;
  /** The width the drawer takes, each time it changes; 0 once it is closed. */
  onWidth?: (width: number) => void;
}

/** "Private model: choose a model" → "Choose a model". */
function sentence(message: string): string {
  const text = message.replace(/^[^:]*:\s*/, '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function tile(node: WorkflowNode, customProviders: CustomProviderData[]): JSX.Element {
  if (node.type === 'inference') {
    return node.source === 'routing' ? (
      <IconModel size={18} />
    ) : (
      routeIcon(node.route, customProviders, 20)
    );
  }
  if (node.type === 'condition') return <IconBranch size={18} />;
  if (node.type === 'guard') return <IconMask size={18} />;
  if (node.type === 'decision') return <IconDecision size={18} />;
  if (node.type === 'restore') return <IconRestore size={18} />;
  if (node.type === 'block') return <IconBlock size={18} />;
  return <IconRequest size={18} />;
}

const InspectorHeader: Component<
  Pick<Props, 'node' | 'onAnswer' | 'customProviders' | 'onClose'>
> = (props) => (
  <header class="wf-inspector__header">
    <span class={`wf-inspector__tile wf-inspector__tile--${props.node.type}`}>
      {tile(props.node, props.customProviders)}
    </span>
    <div class="wf-inspector__heading">
      <h2 class="wf-inspector__kind" id="wf-inspector-title">
        {NODE_KIND_LABELS[props.node.type]}
      </h2>
      <div class="wf-inspector__hint">{nodeKindHint(props.node.type, props.onAnswer)}</div>
    </div>
    <button type="button" class="wf-icon-button" onClick={props.onClose} aria-label="Close">
      <IconClose size={15} />
    </button>
  </header>
);

/** What must be fixed on the step, then what is only worth knowing. */
const InspectorNotices: Component<Pick<Props, 'issues' | 'warnings'>> = (props) => (
  <>
    <Show when={props.issues.length > 0}>
      <ul class="wf-inspector__issues" aria-label="To finish">
        <For each={props.issues}>
          {(issue) => (
            <li>
              <IconAlert size={13} />
              {sentence(issue.message)}
            </li>
          )}
        </For>
      </ul>
    </Show>
    <Show when={(props.warnings ?? []).length > 0}>
      <ul class="wf-inspector__issues wf-inspector__issues--note" aria-label="Worth a look">
        <For each={props.warnings}>
          {(warning) => (
            <li>
              <IconAlert size={13} />
              {sentence(warning.message)}
            </li>
          )}
        </For>
      </ul>
    </Show>
  </>
);

/** What can be done with the step itself, and the Save the drawer may be hiding. */
const InspectorFooter: Component<
  Pick<Props, 'node' | 'dirty' | 'saving' | 'onSwap' | 'onDelete' | 'onSave'>
> = (props) => {
  const ports = () => workflowPorts(props.node);
  // The branches of a decision are its answers: swapping two of them would only mislabel them.
  const swappable = () => ports().length === 2 && props.node.type !== 'decision';
  return (
    <footer class="wf-inspector__footer">
      <div class="wf-inspector__step-actions">
        <Show when={swappable()}>
          <button type="button" class="wf-text-button" onClick={props.onSwap}>
            <IconSwap size={14} />
            Swap {ports().join(' and ')}
          </button>
        </Show>
        <Show when={props.node.type !== 'start'}>
          <button
            type="button"
            class="wf-text-button wf-text-button--danger"
            onClick={props.onDelete}
          >
            <IconTrash size={14} />
            Delete step
          </button>
        </Show>
      </div>
      <div class="wf-inspector__save">
        <Show when={props.dirty}>
          <span class="wf-status wf-status--draft">Unsaved changes</span>
        </Show>
        <button
          type="button"
          class="btn btn--primary btn--sm"
          disabled={!props.dirty || props.saving}
          onClick={props.onSave}
        >
          {props.saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </footer>
  );
};

/** Tells the page how wide the drawer is, so the canvas keeps the edited step beside it. */
function reportWidth(drawer: () => HTMLElement | undefined, props: Props): void {
  onMount(() => {
    const element = drawer();
    if (!element) return;
    props.onWidth?.(element.offsetWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => props.onWidth?.(element.offsetWidth));
    observer.observe(element);
    onCleanup(() => observer.disconnect());
  });
  onCleanup(() => props.onWidth?.(0));
}

/** Escape closes the drawer, unless a field used the key or a dialog is open above it. */
function closeOnEscape(props: Props): void {
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.cancelBubble) return;
    if (!props.suspended) props.onClose();
  };
  onMount(() => document.addEventListener('keydown', onKey));
  onCleanup(() => document.removeEventListener('keydown', onKey));
}

/** Keeps the focus in the drawer, and gives it back to the step it showed once it is closed. */
function keepFocus(drawer: () => HTMLElement | undefined, props: Props): void {
  // The step the drawer was last showing: where the focus goes back to.
  let lastId = props.node.id;
  createEffect(() => {
    lastId = props.node.id;
  });
  useFocusTrap(() => true, drawer, {
    initialFocus: drawer,
    fallbackFocus: () => document.querySelector<HTMLElement>(`[data-node-id="${lastId}"]`),
  });
}

/** The name of the step, as the canvas shows it. */
const StepName: Component<Pick<Props, 'node' | 'onChange'>> = (props) => (
  <Field label="Name" for="wf-node-name">
    <input
      id="wf-node-name"
      class="modal-card__input wf-input"
      type="text"
      maxLength={WORKFLOW_LIMITS.label}
      value={props.node.label}
      onInput={(event) => props.onChange({ label: event.currentTarget.value })}
    />
  </Field>
);

/**
 * Side panel with the settings of the selected step. The focus goes in when
 * it opens and stays in while Tab is pressed; Escape closes it and gives the
 * focus back to the step.
 */
const WorkflowInspector: Component<Props> = (props) => {
  let drawer: HTMLElement | undefined;
  closeOnEscape(props);
  keepFocus(() => drawer, props);
  reportWidth(() => drawer, props);
  return (
    <Portal>
      <div class="wf-drawer-backdrop" aria-hidden="true" onClick={props.onClose} />
      <aside
        ref={drawer}
        class="wf-inspector wf-overlay"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wf-inspector-title"
        tabindex={-1}
      >
        <InspectorHeader
          node={props.node}
          onAnswer={props.onAnswer}
          customProviders={props.customProviders}
          onClose={props.onClose}
        />
        <div class="wf-inspector__body">
          <InspectorNotices issues={props.issues} warnings={props.warnings} />
          <Show when={props.node.type !== 'start'}>
            <StepName node={props.node} onChange={props.onChange} />
          </Show>
          <WorkflowInspectorForm {...props} />
        </div>
        <InspectorFooter
          node={props.node}
          dirty={props.dirty}
          saving={props.saving}
          onSwap={props.onSwap}
          onDelete={props.onDelete}
          onSave={props.onSave}
        />
      </aside>
    </Portal>
  );
};

export default WorkflowInspector;
