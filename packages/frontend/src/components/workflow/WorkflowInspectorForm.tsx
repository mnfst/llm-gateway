import { Match, Switch, type Component } from 'solid-js';
import type { WorkflowNode } from 'manifest-shared';
import type { KeyRoutes } from '../../services/workflow-routes.js';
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
  /** The key the steps belong to. */
  agentName: string;
  /** The routes of the key, and what changes them. */
  routes: KeyRoutes;
  /** The custom routes another step of the canvas, or a saved step, sends requests to. */
  lockedTiers: ReadonlySet<string>;
  /** True for a Model step whose answer a step reads before it is sent. */
  checked: boolean;
  /** `said` names a change the canvas offers to take back. */
  onChange: (patch: Partial<WorkflowNode>, said?: string) => void;
}

type NodeOf<T extends WorkflowNode['type']> = Extract<WorkflowNode, { type: T }>;

/** The settings that depend on the kind of step. */
const WorkflowInspectorForm: Component<InspectorFormProps> = (props) => (
  <Switch>
    <Match when={props.node.type === 'start'}>
      <p class="wf-inspector__note">
        Requests enter here with their messages, headers and <code>metadata</code>. Add steps after
        it to check or change the request, and to decide which route answers.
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
        agentName={props.agentName}
        node={props.node as NodeOf<'inference'>}
        routes={props.routes}
        lockedTiers={props.lockedTiers}
        checked={props.checked}
        onChange={props.onChange}
      />
    </Match>
  </Switch>
);

export default WorkflowInspectorForm;
