import { useNavigate, useParams } from '@solidjs/router';
import {
  Show,
  Suspense,
  createEffect,
  createResource,
  createSignal,
  lazy,
  on,
  type Accessor,
  type Component,
  type Resource,
} from 'solid-js';
import type { WorkflowIssue } from 'manifest-shared';
import ErrorState from '../components/ErrorState.jsx';
import WorkflowLeaveGuard from '../components/workflow/WorkflowLeaveGuard.jsx';
import WorkflowProblem from '../components/workflow/WorkflowProblem.jsx';
import { WorkflowReviews } from '../components/workflow/WorkflowReviews.jsx';
import WorkflowRuns from '../components/workflow/WorkflowRuns.jsx';
import WorkflowToolbar from '../components/workflow/WorkflowToolbar.jsx';
import WorkflowWorkspace from '../components/workflow/WorkflowWorkspace.jsx';
import {
  getAvailableModels,
  getCustomProviders,
  getProviders,
  type AvailableModel,
  type CustomProviderData,
  type RoutingProvider,
} from '../services/api.js';
import { agentPath } from '../services/routing.js';
import { messagePing } from '../services/sse.js';
import { createWorkflowEditor, type WorkflowEditor } from '../services/workflow-editor.js';
import type { PortRef } from '../services/workflow-graph.js';
import { createStepPicker, type StepPicker } from '../services/workflow-step-picker.js';
// Route-scoped: the model picker's styles live in the routing stylesheet.
import '../styles/routing.css';
import '../styles/workflow.css';

const ModelPickerModal = lazy(() => import('../components/ModelPickerModal.jsx'));
const RequestDrawer = lazy(() => import('../components/RequestDrawer.jsx'));

/** What the key can route to: its models and where they come from. */
interface Catalog {
  models: Accessor<AvailableModel[]>;
  providers: Accessor<RoutingProvider[]>;
  customProviders: Accessor<CustomProviderData[]>;
  refresh: () => void;
}

/** A list resource read as an empty list while it loads or when loading failed. */
function listOf<T>(resource: Resource<T[]>): Accessor<T[]> {
  return () => (resource.error ? [] : (resource() ?? []));
}

function createCatalog(agentName: Accessor<string>): Catalog {
  const [models, { refetch: refetchModels }] = createResource(agentName, getAvailableModels);
  const [providers, { refetch: refetchProviders }] = createResource(agentName, getProviders);
  const [customProviders] = createResource(agentName, getCustomProviders);
  return {
    models: listOf(models),
    providers: listOf(providers),
    customProviders: listOf(customProviders),
    refresh: () => {
      void refetchModels();
      void refetchProviders();
    },
  };
}

interface PickerProps {
  agentName: string;
  catalog: Catalog;
  picker: StepPicker;
  onConnectProviders: () => void;
}

/** The existing model picker, opened above the canvas for the step being edited. */
const StepPickerModal: Component<PickerProps> = (props) => (
  <Show when={props.picker.stepId()}>
    <Suspense fallback={null}>
      <ModelPickerModal
        tierId={props.picker.tierId()}
        agentName={props.agentName}
        models={props.catalog.models()}
        tiers={props.picker.tiers()}
        customProviders={props.catalog.customProviders()}
        connectedProviders={props.catalog.providers()}
        onSelect={props.picker.choose}
        onClose={props.picker.close}
        onConnectProviders={props.onConnectProviders}
        onProviderRefreshed={props.catalog.refresh}
      />
    </Suspense>
  </Show>
);

interface ToolbarProps {
  editor: WorkflowEditor;
  /** Opens the menu of an open branch on the canvas. */
  onOpenBranch: (at: PortRef) => void;
}

/** Status and actions, wired to the editor. */
const EditorToolbar: Component<ToolbarProps> = (props) => {
  /** An open branch is finished from its menu; anything else from the settings of its step. */
  const openIssue = (issue: WorkflowIssue) => {
    if (issue.code !== 'dangling_output' || !issue.port) {
      props.editor.select(issue.nodeId);
      return;
    }
    props.editor.select(null);
    props.onOpenBranch({ nodeId: issue.nodeId, port: issue.port });
  };
  return (
    <WorkflowToolbar
      enabled={props.editor.enabled()}
      dirty={props.editor.dirty()}
      saved={props.editor.saved()?.saved ?? false}
      saving={props.editor.busy() === 'save'}
      loading={props.editor.loading()}
      issues={props.editor.issues()}
      warnings={props.editor.warnings()}
      onSave={() => void props.editor.save()}
      onSaveAndEnable={() => void props.editor.saveAndEnable()}
      onDiscard={props.editor.discard}
      onToggle={() => void props.editor.toggle()}
      onTemplate={props.editor.applyTemplate}
      onIssue={openIssue}
      onWarning={props.editor.select}
    />
  );
};

interface RunsProps {
  editor: WorkflowEditor;
  models: AvailableModel[];
  requestsHref: string;
  onOpenRequest: (requestId: string) => void;
}

/** The latest requests of the key, wired to the editor. */
const EditorRuns: Component<RunsProps> = (props) => (
  <WorkflowRuns
    runs={props.editor.runList()}
    loading={props.editor.runsLoading()}
    error={props.editor.runsError()}
    enabled={props.editor.enabled()}
    models={props.models}
    selectedId={props.editor.selectedRun()?.id ?? null}
    stepIds={new Set(props.editor.draft()?.nodes.map((node) => node.id))}
    requestsHref={props.requestsHref}
    onSelect={props.editor.showRun}
    onRefresh={() => void props.editor.refetchRuns()}
    onOpenRequest={props.onOpenRequest}
  />
);

/** The request of a run, in the drawer the Requests log opens. */
const RequestPanel: Component<{ requestId: string | null; onClose: () => void }> = (props) => (
  <Show when={props.requestId}>
    <Suspense fallback={null}>
      <RequestDrawer messageId={props.requestId} onClose={props.onClose} />
    </Suspense>
  </Show>
);

/** The key's request workflow: a canvas of steps before and after the model that answers. */
const Workflow: Component = () => {
  const params = useParams<{ agentName: string }>();
  const navigate = useNavigate();
  const agentName = () => decodeURIComponent(params.agentName);
  const editor = createWorkflowEditor(agentName);
  const catalog = createCatalog(agentName);
  const picker = createStepPicker(editor);
  const [openBranch, setOpenBranch] = createSignal<PortRef | null>(null);
  const [openRequest, setOpenRequest] = createSignal<string | null>(null);

  // A new request reached the gateway: show it in the recent list.
  createEffect(on(messagePing, () => editor.refetchRuns(), { defer: true }));
  // Another key: the request of the one before is not its business.
  createEffect(on(agentName, () => setOpenRequest(null), { defer: true }));

  return (
    <div class="wf-page">
      <Show
        when={!editor.state.error}
        fallback={<ErrorState error={editor.state.error} onRetry={editor.refetch} />}
      >
        <EditorToolbar editor={editor} onOpenBranch={setOpenBranch} />
        <WorkflowProblem problem={editor.saved()?.problem} enabled={editor.enabled()} />
        <WorkflowWorkspace
          editor={editor}
          models={catalog.models()}
          customProviders={catalog.customProviders()}
          dialogOpen={picker.stepId() !== null || openRequest() !== null}
          openBranch={openBranch()}
          onPickModel={picker.open}
        />
        <EditorRuns
          editor={editor}
          models={catalog.models()}
          requestsHref={agentPath(agentName(), '/requests')}
          onOpenRequest={setOpenRequest}
        />
        {/* A key that never saved a workflow has held nothing. */}
        <Show when={editor.saved()?.saved}>
          <WorkflowReviews agentName={agentName()} />
        </Show>
      </Show>
      <StepPickerModal
        agentName={agentName()}
        catalog={catalog}
        picker={picker}
        onConnectProviders={() => navigate(agentPath(agentName(), '/providers'))}
      />
      <RequestPanel requestId={openRequest()} onClose={() => setOpenRequest(null)} />
      <WorkflowLeaveGuard dirty={editor.dirty()} />
    </div>
  );
};

export default Workflow;
