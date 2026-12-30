import { Match, Switch, type Component } from 'solid-js';
import type { WorkflowNode } from 'manifest-shared';
import type { AvailableModel, CustomProviderData } from '../../services/api.js';
import WorkflowConditionForm from './WorkflowConditionForm.js';
import WorkflowDecisionForm from './WorkflowDecisionForm.js';
import { WorkflowInferenceForm } from './WorkflowModelForms.js';
import { WorkflowBlockForm, WorkflowGuardForm, WorkflowRestoreNote } from './WorkflowGuardForm.js';

export interface InspectorFormProps {
  node: WorkflowNode;
  /** True when the step sits after the model. */
  onAnswer: boolean;
  /** True for a Block step the "unsure" branch of a Decision step leads to. */
  afterUnsure?: boolean;
  models: AvailableModel[];
  customProviders: CustomProviderData[];
  onChange: (patch: Partial<WorkflowNode>) => void;
  onPickModel: () => void;
}

type NodeOf<T extends WorkflowNode['type']> = Extract<WorkflowNode, { type: T }>;

/** The settings that depend on the kind of step. */
const WorkflowInspectorForm: Component<InspectorFormProps> = (props) => (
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
      <WorkflowBlockForm
        node={props.node as NodeOf<'block'>}
        afterUnsure={props.afterUnsure}
        onChange={props.onChange}
      />
    </Match>
    <Match when={props.node.type === 'condition'}>
      <WorkflowConditionForm node={props.node as NodeOf<'condition'>} onChange={props.onChange} />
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

export default WorkflowInspectorForm;
