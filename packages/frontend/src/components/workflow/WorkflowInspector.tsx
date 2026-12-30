import { type Component, For, type JSX, Match, Show, Switch, onCleanup, onMount } from 'solid-js';
import { Portal } from 'solid-js/web';
import {
  WORKFLOW_LIMITS,
  workflowPorts,
  type WorkflowIssue,
  type WorkflowNode,
} from 'manifest-shared';
import type { AvailableModel, CustomProviderData } from '../../services/api.js';
import { NODE_KIND_LABELS, nodeKindHint } from '../../services/workflow-display.js';
import { routeIcon } from './RouteLabel.js';
import WorkflowConditionForm from './WorkflowConditionForm.js';
import WorkflowDecisionForm from './WorkflowDecisionForm.js';
import { Field } from './WorkflowFields.js';
import { WorkflowClassifierForm, WorkflowInferenceForm } from './WorkflowModelForms.js';
import { WorkflowBlockForm, WorkflowGuardForm, WorkflowRestoreNote } from './WorkflowGuardForm.js';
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
  IconShield,
  IconSwap,
  IconTrash,
} from './icons.js';

interface Props {
  node: WorkflowNode;
  /** True when the step sits after the model. */
  onAnswer: boolean;
  issues: WorkflowIssue[];
  models: AvailableModel[];
  customProviders: CustomProviderData[];
  onChange: (patch: Partial<WorkflowNode>) => void;
  onPickModel: () => void;
  onSwap: () => void;
  onDelete: () => void;
  onClose: () => void;
}

type NodeOf<T extends WorkflowNode['type']> = Extract<WorkflowNode, { type: T }>;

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
  if (node.type === 'classifier') return <IconShield size={18} />;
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
      <div class="wf-inspector__kind">{NODE_KIND_LABELS[props.node.type]}</div>
      <div class="wf-inspector__hint">{nodeKindHint(props.node.type, props.onAnswer)}</div>
    </div>
    <button type="button" class="wf-icon-button" onClick={props.onClose} aria-label="Close">
      <IconClose size={15} />
    </button>
  </header>
);

/** The settings that depend on the kind of step. */
const InspectorForm: Component<Props> = (props) => (
  <Switch>
    <Match when={props.node.type === 'start'}>
      <p class="wf-inspector__note">
        Requests enter here with their messages, headers and <code>metadata</code>. Add steps after
        it to check or change the request, and to decide which model answers.
      </p>
    </Match>
    <Match when={props.node.type === 'guard'}>
      <WorkflowGuardForm
        node={props.node as NodeOf<'guard'>}
        onAnswer={props.onAnswer}
        models={props.models}
        customProviders={props.customProviders}
        onPickModel={props.onPickModel}
        onChange={props.onChange}
      />
    </Match>
    <Match when={props.node.type === 'decision'}>
      <WorkflowDecisionForm node={props.node as NodeOf<'decision'>} onChange={props.onChange} />
    </Match>
    <Match when={props.node.type === 'restore'}>
      <WorkflowRestoreNote />
    </Match>
    <Match when={props.node.type === 'block'}>
      <WorkflowBlockForm node={props.node as NodeOf<'block'>} onChange={props.onChange} />
    </Match>
    <Match when={props.node.type === 'condition'}>
      <WorkflowConditionForm node={props.node as NodeOf<'condition'>} onChange={props.onChange} />
    </Match>
    <Match when={props.node.type === 'classifier'}>
      <WorkflowClassifierForm
        node={props.node as NodeOf<'classifier'>}
        models={props.models}
        customProviders={props.customProviders}
        onPickModel={props.onPickModel}
        onChange={props.onChange}
      />
    </Match>
    <Match when={props.node.type === 'inference'}>
      <WorkflowInferenceForm
        node={props.node as NodeOf<'inference'>}
        models={props.models}
        customProviders={props.customProviders}
        onPickModel={props.onPickModel}
        onChange={props.onChange}
      />
    </Match>
  </Switch>
);

const InspectorFooter: Component<Pick<Props, 'node' | 'onSwap' | 'onDelete'>> = (props) => {
  const ports = () => workflowPorts(props.node);
  // The branches of a decision are its answers: swapping two of them would only mislabel them.
  const swappable = () => ports().length === 2 && props.node.type !== 'decision';
  return (
    <footer class="wf-inspector__footer">
      <Show when={swappable()}>
        <button type="button" class="wf-text-button" onClick={props.onSwap}>
          <IconSwap size={14} />
          Swap {ports().join(' and ')}
        </button>
      </Show>
      <button type="button" class="wf-text-button wf-text-button--danger" onClick={props.onDelete}>
        <IconTrash size={14} />
        Delete step
      </button>
    </footer>
  );
};

/** Side panel with the settings of the selected step. */
const WorkflowInspector: Component<Props> = (props) => {
  // A drawer: Escape closes it, like the backdrop and the close button.
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') props.onClose();
  };
  onMount(() => document.addEventListener('keydown', onKey));
  onCleanup(() => document.removeEventListener('keydown', onKey));
  return (
    <Portal>
      <div class="wf-drawer-backdrop" aria-hidden="true" onClick={props.onClose} />
      <aside
        class="wf-inspector wf-overlay"
        role="dialog"
        aria-label={`${NODE_KIND_LABELS[props.node.type]} settings`}
      >
        <InspectorHeader
          node={props.node}
          onAnswer={props.onAnswer}
          customProviders={props.customProviders}
          onClose={props.onClose}
        />
        <div class="wf-inspector__body">
          <Show when={props.issues.length > 0}>
            <ul class="wf-inspector__issues">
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
          <Show when={props.node.type !== 'start'}>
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
          </Show>
          <InspectorForm {...props} />
        </div>
        <Show when={props.node.type !== 'start'}>
          <InspectorFooter node={props.node} onSwap={props.onSwap} onDelete={props.onDelete} />
        </Show>
      </aside>
    </Portal>
  );
};

export default WorkflowInspector;
