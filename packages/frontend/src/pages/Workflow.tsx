import { isAnswerStep } from '../services/workflow-graph.js';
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
import type { AuthType, ModelRoute } from 'manifest-shared';
import ErrorState from '../components/ErrorState.jsx';
import WorkflowCanvas from '../components/workflow/WorkflowCanvas.jsx';
import WorkflowInspector from '../components/workflow/WorkflowInspector.jsx';
import WorkflowRuns from '../components/workflow/WorkflowRuns.jsx';
import WorkflowTestPanel from '../components/workflow/WorkflowTestPanel.jsx';
import WorkflowToolbar from '../components/workflow/WorkflowToolbar.jsx';
import { IconPlay } from '../components/workflow/icons.jsx';
import {
  getAvailableModels,
  getCustomProviders,
  getProviders,
  type AvailableModel,
  type CustomProviderData,
  type RoutingProvider,
  type TierAssignment,
} from '../services/api.js';
import { agentPath } from '../services/routing.js';
import { messagePing } from '../services/sse.js';
import { createWorkflowEditor, type WorkflowEditor } from '../services/workflow-editor.js';
// Route-scoped: the model picker's styles live in the routing stylesheet.
import '../styles/routing.css';
import '../styles/workflow.css';

const ModelPickerModal = lazy(() => import('../components/ModelPickerModal.jsx'));

const INSPECTOR_WIDTH = 372;
/** Space the test button, or the open test box, takes at the bottom of the canvas. */
const TEST_BUTTON_SPACE = 64;
const TEST_BOX_SPACE = 176;
/** What the box grows by once a test shows what the model receives. */
const TEST_PREVIEW_SPACE = 132;
const PICKER_PREFIX = 'workflow-step:';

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

/**
 * The model picker, opened for one step at a time. The picker marks the current
 * model of a "tier": it is given one for the step being edited, under a
 * prefixed id so a step can never be mistaken for a real tier.
 */
function createStepPicker(editor: WorkflowEditor) {
  const [stepId, setStepId] = createSignal<string | null>(null);
  const tierId = () => `${PICKER_PREFIX}${stepId() ?? ''}`;
  const step = () => editor.draft()?.nodes.find((n) => n.id === stepId());
  const tiers = (): TierAssignment[] => {
    const node = step();
    // A guardrail's model is the one that finds names for it.
    const route: ModelRoute | null =
      node?.type === 'guard'
        ? (node.ai?.route ?? null)
        : node && 'route' in node
          ? node.route
          : null;
    return [
      {
        id: tierId(),
        agent_id: '',
        tier: tierId(),
        override_route: route,
        auto_assigned_route: null,
        fallback_routes: null,
        updated_at: '',
      },
    ];
  };
  const choose = (tier: string, model: string, provider: string, authType?: AuthType) => {
    const route = { provider, authType: authType ?? 'api_key', model, keyLabel: null };
    const node = step();
    const patch =
      node?.type === 'guard' && node.ai
        ? { ai: { ...node.ai, route } }
        : node?.type === 'inference'
          ? { route, source: 'model' as const }
          : { route };
    editor.change(tier.slice(PICKER_PREFIX.length), patch);
    setStepId(null);
  };
  return { stepId, tierId, tiers, choose, open: setStepId, close: () => setStepId(null) };
}

type StepPicker = ReturnType<typeof createStepPicker>;

interface PanelsProps {
  editor: WorkflowEditor;
  catalog: Catalog;
  picker: StepPicker;
  testOpen: boolean;
  onTestOpen: (open: boolean) => void;
}

/** What floats on the canvas: the selected step's settings and the test box. */
const CanvasPanels: Component<PanelsProps> = (props) => (
  <>
    <Show when={props.editor.selectedNode()}>
      {(node) => (
        <WorkflowInspector
          node={node()}
          onAnswer={(() => {
            const draft = props.editor.draft();
            return !!draft && isAnswerStep(draft, node().id);
          })()}
          issues={props.editor.issues().filter((i) => i.nodeId === node().id)}
          models={props.catalog.models()}
          customProviders={props.catalog.customProviders()}
          onChange={(patch) => props.editor.change(node().id, patch)}
          onPickModel={() => props.picker.open(node().id)}
          onSwap={() => props.editor.swap(node().id)}
          onDelete={() => props.editor.remove(node().id)}
          onClose={() => props.editor.select(null)}
        />
      )}
    </Show>
    <Show
      when={props.testOpen}
      fallback={
        <button
          type="button"
          class="wf-test-button wf-overlay"
          onClick={() => props.onTestOpen(true)}
        >
          <IconPlay size={13} />
          Test workflow
        </button>
      }
    >
      <WorkflowTestPanel
        definition={props.editor.draft()!}
        models={props.catalog.models()}
        result={props.editor.testResult()}
        running={props.editor.busy() === 'test'}
        onRun={props.editor.test}
        onClose={() => {
          props.onTestOpen(false);
          props.editor.clearRun();
        }}
      />
    </Show>
  </>
);

/** The canvas with the draft on it, or a placeholder while the workflow loads. */
const Workspace: Component<PanelsProps> = (props) => (
  <Show
    when={props.editor.draft() && props.editor.layout()}
    fallback={<div class="wf-canvas wf-canvas--loading" aria-busy="true" />}
  >
    <WorkflowCanvas
      definition={props.editor.draft()!}
      layout={props.editor.layout()!}
      selectedId={props.editor.selectedId()}
      issues={props.editor.issues()}
      highlight={props.editor.highlight()}
      steps={props.editor.shownResult()?.steps ?? []}
      models={props.catalog.models()}
      customProviders={props.catalog.customProviders()}
      insetRight={props.editor.selectedNode() ? INSPECTOR_WIDTH : 0}
      insetBottom={
        props.testOpen
          ? TEST_BOX_SPACE + (props.editor.testResult() ? TEST_PREVIEW_SPACE : 0)
          : TEST_BUTTON_SPACE
      }
      onSelect={props.editor.select}
      onAdd={props.editor.add}
      onConnect={props.editor.connect}
    >
      <CanvasPanels {...props} />
    </WorkflowCanvas>
  </Show>
);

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

/** Title, status and actions, wired to the editor. */
const EditorToolbar: Component<{ editor: WorkflowEditor }> = (props) => (
  <WorkflowToolbar
    enabled={props.editor.enabled()}
    dirty={props.editor.dirty()}
    saved={props.editor.saved()?.saved ?? false}
    saving={props.editor.busy() === 'save'}
    issues={props.editor.issues()}
    onSave={props.editor.save}
    onDiscard={props.editor.discard}
    onToggle={props.editor.toggle}
    onTemplate={props.editor.applyTemplate}
    onIssue={props.editor.select}
  />
);

/** The key's request workflow: a canvas of steps before and after the model that answers. */
const Workflow: Component = () => {
  const params = useParams<{ agentName: string }>();
  const navigate = useNavigate();
  const agentName = () => decodeURIComponent(params.agentName);
  const editor = createWorkflowEditor(agentName);
  const catalog = createCatalog(agentName);
  const picker = createStepPicker(editor);
  const [testOpen, setTestOpen] = createSignal(false);

  // A new request reached the gateway: show it in the recent list.
  createEffect(on(messagePing, () => editor.refetchRuns(), { defer: true }));

  return (
    <div class="wf-page">
      <Show
        when={!editor.state.error}
        fallback={<ErrorState error={editor.state.error} onRetry={editor.refetch} />}
      >
        <EditorToolbar editor={editor} />
        <Workspace
          editor={editor}
          catalog={catalog}
          picker={picker}
          testOpen={testOpen()}
          onTestOpen={setTestOpen}
        />
        <WorkflowRuns
          runs={listOf(editor.runs)()}
          models={catalog.models()}
          selectedId={editor.selectedRun()?.id ?? null}
          onSelect={editor.showRun}
          onRefresh={() => editor.refetchRuns()}
        />
      </Show>
      <StepPickerModal
        agentName={agentName()}
        catalog={catalog}
        picker={picker}
        onConnectProviders={() => navigate(agentPath(agentName(), '/providers'))}
      />
    </div>
  );
};

export default Workflow;
