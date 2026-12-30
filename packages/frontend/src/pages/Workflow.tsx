import { A, useParams } from '@solidjs/router';
import {
  Show,
  Suspense,
  createEffect,
  createMemo,
  createSignal,
  lazy,
  on,
  type Component,
} from 'solid-js';
import type { WorkflowIssue } from 'manifest-shared';
import ErrorState from '../components/ErrorState.jsx';
import NoConnectionsPrompt from '../components/NoConnectionsPrompt.jsx';
import RoutingDeprecationNotice from '../components/RoutingDeprecationNotice.jsx';
import RoutingModals from '../components/RoutingModals.js';
import WorkflowLeaveGuard from '../components/workflow/WorkflowLeaveGuard.jsx';
import WorkflowProblem from '../components/workflow/WorkflowProblem.jsx';
import { WorkflowReviews } from '../components/workflow/WorkflowReviews.jsx';
import WorkflowRuns from '../components/workflow/WorkflowRuns.jsx';
import WorkflowToolbar from '../components/workflow/WorkflowToolbar.jsx';
import WorkflowWorkspace from '../components/workflow/WorkflowWorkspace.jsx';
import { keyLegacyRoutingPath } from '../services/key-paths.js';
import { agentPath } from '../services/routing.js';
import { messagePing } from '../services/sse.js';
import { createWorkflowEditor, type WorkflowEditor } from '../services/workflow-editor.js';
import type { PortRef } from '../services/workflow-graph.js';
import { routeAsTier } from '../services/workflow-route-view.js';
import { createKeyRoutes, type KeyRoutes } from '../services/workflow-routes.js';
import type { RunNames } from '../services/workflow-run-display.js';
// Route-scoped: the model picker's styles live in the routing stylesheet.
import '../styles/routing.css';
import '../styles/workflow.css';

const RequestDrawer = lazy(() => import('../components/RequestDrawer.jsx'));

/** The model pickers of the old Routing page, opened above the canvas for a route. */
const RoutePickers: Component<{ agentName: () => string; routes: KeyRoutes }> = (props) => {
  const tiers = createMemo(() => props.routes.routes().map(routeAsTier));
  return (
    <RoutingModals
      agentName={props.agentName}
      dropdownTier={props.routes.pickers.modelSlot}
      onDropdownClose={props.routes.pickers.closeModel}
      fallbackPickerTier={props.routes.pickers.fallbackSlot}
      onFallbackPickerClose={props.routes.pickers.closeFallback}
      streamOnly={props.routes.pickers.streamOnly}
      showProviderModal={() => false}
      onProviderModalClose={() => undefined}
      instructionModal={() => null}
      onInstructionClose={() => undefined}
      models={() => props.routes.catalog().models}
      tiers={tiers}
      customProviders={() => props.routes.catalog().customProviders}
      connectedProviders={props.routes.connectedProviders}
      getTier={(slot) => tiers().find((tier) => tier.tier === slot)}
      onOverride={(...pick) => void props.routes.pickers.pickModel(...pick)}
      onAddFallback={(...pick) => void props.routes.pickers.pickFallback(...pick)}
      onProviderUpdate={async () => {
        await props.routes.refetch();
      }}
    />
  );
};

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
      dirty={props.editor.dirty()}
      saved={props.editor.saved()?.saved ?? false}
      saving={props.editor.busy() === 'save'}
      loading={props.editor.loading()}
      issues={props.editor.issues()}
      warnings={props.editor.warnings()}
      onSave={() => void props.editor.save()}
      onDiscard={props.editor.discard}
      onReset={() => void props.editor.reset()}
      onIssue={openIssue}
      onWarning={props.editor.select}
    />
  );
};

interface RunsProps {
  editor: WorkflowEditor;
  names: RunNames;
  requestsHref: string;
  onOpenRequest: (requestId: string) => void;
}

/** The latest requests of the key, wired to the editor. */
const EditorRuns: Component<RunsProps> = (props) => (
  <WorkflowRuns
    runs={props.editor.runList()}
    loading={props.editor.runsLoading()}
    error={props.editor.runsError()}
    saved={props.editor.saved()?.saved ?? false}
    names={props.names}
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

/** A key that still uses the routing being retired: where its settings are now. */
const LegacyNotice: Component<{ agentName: string }> = (props) => (
  <RoutingDeprecationNotice title="This key still uses complexity or task-specific routing.">
    Both are being retired. They still apply to the requests sent to the default route, and their
    settings are on the <A href={keyLegacyRoutingPath(props.agentName)}>former Routing page</A>.
  </RoutingDeprecationNotice>
);

interface BodyProps {
  agentName: string;
  editor: WorkflowEditor;
  routes: KeyRoutes;
  /** True while the request of a run is open in its drawer. */
  requestOpen: boolean;
  onOpenRequest: (requestId: string) => void;
}

/** The toolbar, the canvas and what is listed under it, for a key that can reach a provider. */
const RoutingBody: Component<BodyProps> = (props) => {
  const [openBranch, setOpenBranch] = createSignal<PortRef | null>(null);
  const names = createMemo((): RunNames => ({
    definition: props.editor.draft(),
    routes: props.routes.routes(),
  }));
  return (
    <>
      <EditorToolbar editor={props.editor} onOpenBranch={setOpenBranch} />
      <WorkflowProblem problem={props.editor.saved()?.problem} />
      <Show when={props.routes.legacy()}>
        <LegacyNotice agentName={props.agentName} />
      </Show>
      <WorkflowWorkspace
        agentName={props.agentName}
        editor={props.editor}
        routes={props.routes}
        names={names()}
        dialogOpen={props.routes.pickers.open() || props.requestOpen}
        openBranch={openBranch()}
      />
      <EditorRuns
        editor={props.editor}
        names={names()}
        requestsHref={agentPath(props.agentName, '/requests')}
        onOpenRequest={props.onOpenRequest}
      />
      {/* A key that never saved its steps has held nothing. */}
      <Show when={props.editor.saved()?.saved}>
        <WorkflowReviews agentName={props.agentName} />
      </Show>
    </>
  );
};

/**
 * The Routing tab of a key: a canvas of steps that decide which route answers
 * a request, and what checks it and its answer on the way.
 */
const Workflow: Component = () => {
  const params = useParams<{ agentName: string }>();
  const agentName = () => decodeURIComponent(params.agentName);
  const routes = createKeyRoutes(agentName);
  const editor = createWorkflowEditor(agentName, { tierIds: routes.tierIds });
  const [openRequest, setOpenRequest] = createSignal<string | null>(null);
  const failure = () => editor.state.error ?? routes.error();
  // Only what failed is read again: reading the steps again would replace the draft.
  const retry = () => {
    if (editor.state.error) void editor.refetch();
    if (routes.error()) void routes.refetch();
  };

  // A new request reached the gateway: show it in the recent list.
  createEffect(on(messagePing, () => editor.refetchRuns(), { defer: true }));
  // Another key: the request of the one before is not its business.
  createEffect(on(agentName, () => setOpenRequest(null), { defer: true }));

  return (
    <div class="wf-page">
      <Show when={!failure()} fallback={<ErrorState error={failure()} onRetry={retry} />}>
        <Show
          when={routes.ready()}
          fallback={<div class="wf-canvas wf-canvas--loading" aria-busy="true" />}
        >
          <Show when={routes.hasProvider()} fallback={<NoConnectionsPrompt />}>
            <RoutingBody
              agentName={agentName()}
              editor={editor}
              routes={routes}
              requestOpen={openRequest() !== null}
              onOpenRequest={setOpenRequest}
            />
          </Show>
        </Show>
      </Show>
      <RoutePickers agentName={agentName} routes={routes} />
      <RequestPanel requestId={openRequest()} onClose={() => setOpenRequest(null)} />
      <WorkflowLeaveGuard dirty={editor.dirty()} />
    </div>
  );
};

export default Workflow;
