import { createEffect, createMemo, createResource, createSignal, on } from 'solid-js';
import {
  findWorkflowNode,
  workflowIssues,
  workflowWarnings,
  type WorkflowDefinition,
  type WorkflowNode,
  type WorkflowRunRecord,
  type WorkflowTestResult,
} from 'manifest-shared';
import { getWorkflow, getWorkflowRuns, listGuardrails } from './api.js';
import { connectionIssues, type WorkflowConnections } from './workflow-connections.js';
import {
  createEditActions,
  createRunActions,
  createSaveActions,
} from './workflow-editor-actions.js';
import { atStepLimit, sameDefinition } from './workflow-graph.js';
import { highlightForRun, layoutWorkflow } from './workflow-layout.js';
import { routeIssues } from './workflow-route-view.js';

/** The most runs the API lists at once. The list shows a few and filters the rest here. */
const RUNS_LOADED = 50;

/** A change that can be taken back: what the canvas showed before it, and what to say. */
export interface WorkflowUndo {
  definition: WorkflowDefinition;
  selectedId: string | null;
  message: string;
}

/** What the editor needs to know of the key's routes. */
export interface WorkflowEditorOptions {
  /** The ids of the key's custom tiers; undefined while they are not known. */
  tierIds?: () => readonly string[] | undefined;
}

/** The guardrails and decision models of the account; null when they could not be read. */
function loadConnections(): Promise<WorkflowConnections> {
  return listGuardrails().catch(() => null);
}

/** What the page reads from the API: the workflow of the key, its requests, the connections. */
function createEditorResources(agentName: () => string) {
  const [state, { mutate, refetch }] = createResource(agentName, getWorkflow);
  // Kept with the key they belong to: the requests of another key are never listed.
  const [runs, { refetch: refetchRuns }] = createResource(agentName, async (name) => ({
    name,
    list: await getWorkflowRuns(name, RUNS_LOADED),
  }));
  const [connections, { refetch: refetchConnections }] = createResource(loadConnections);
  return {
    state,
    runs,
    connections,
    mutate,
    refetch,
    refetchRuns,
    refetchConnections,
    /** True while the workflow of the key in the address is on its way. */
    loading: () => state.loading,
    /** The saved workflow; undefined while it loads and when loading failed. */
    saved: () => (state.error || state.loading ? undefined : state()),
  };
}

/** What is on the canvas and beside it: the draft, the selection, the run shown, the undo. */
function createEditorSignals() {
  const [draft, setDraft] = createSignal<WorkflowDefinition | null>(null);
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [testResult, setTestResult] = createSignal<WorkflowTestResult | null>(null);
  const [selectedRun, setSelectedRun] = createSignal<WorkflowRunRecord | null>(null);
  const [busy, setBusy] = createSignal<'save' | 'test' | null>(null);
  const [undo, setUndo] = createSignal<WorkflowUndo | null>(null);
  const clearRun = () => {
    setTestResult(null);
    setSelectedRun(null);
  };
  /**
   * Any change to the flow makes an earlier run's path meaningless. A change
   * that says what it did (`note`) can be taken back until the next one.
   */
  const edit = (next: WorkflowDefinition, note?: string) => {
    const before = draft();
    setUndo(
      note && before ? { definition: before, selectedId: selectedId(), message: note } : null,
    );
    setDraft(next);
    clearRun();
  };
  return {
    draft,
    selectedId,
    testResult,
    selectedRun,
    busy,
    undo,
    setDraft,
    setSelectedId,
    setTestResult,
    setSelectedRun,
    setBusy,
    setUndo,
    clearRun,
    edit,
  };
}

/** The saved workflow, the draft being edited, the selection and the run shown. */
function createEditorState(agentName: () => string) {
  const resources = createEditorResources(agentName);
  const signals = createEditorSignals();
  createEffect(on(resources.saved, (loaded) => loaded && signals.setDraft(loaded.definition)));
  // Another key: nothing of the one before may stay on the canvas, or be saved onto this one.
  createEffect(
    on(
      agentName,
      () => {
        signals.setDraft(null);
        signals.setSelectedId(null);
        signals.setUndo(null);
        signals.clearRun();
      },
      { defer: true },
    ),
  );
  return { ...resources, ...signals };
}

export type EditorState = ReturnType<typeof createEditorState>;

/** Everything that keeps the steps from being saved, a lost connection or route included. */
function issuesOf(
  definition: WorkflowDefinition | null,
  s: EditorState,
  options: WorkflowEditorOptions,
) {
  if (!definition) return [];
  return [
    ...workflowIssues(definition),
    ...connectionIssues(definition, s.connections()),
    ...routeIssues(definition, options.tierIds?.()),
  ];
}

/** The recent requests of the key on screen, and where their loading stands. */
function createRunViews(s: EditorState, agentName: () => string) {
  const current = () => {
    const loaded = s.runs.error ? undefined : s.runs();
    return loaded && loaded.name === agentName() ? loaded.list : undefined;
  };
  return {
    runList: (): WorkflowRunRecord[] => current() ?? [],
    /** True until the requests of this key have come once: a refresh keeps the list. */
    runsLoading: () => s.runs.loading && current() === undefined,
    /** Why the requests could not be read; undefined when they were. */
    runsError: (): unknown => s.runs.error,
  };
}

/** Values worked out from the state: issues, layout, what is selected or lit. */
function createEditorViews(s: EditorState, options: WorkflowEditorOptions) {
  const issues = createMemo(() => issuesOf(s.draft(), s, options));
  const warnings = createMemo(() => (s.draft() ? workflowWarnings(s.draft()!) : []));
  const layout = createMemo(() => (s.draft() ? layoutWorkflow(s.draft()!) : null));
  const selectedNode = createMemo((): WorkflowNode | undefined =>
    s.draft() ? findWorkflowNode(s.draft()!, s.selectedId()) : undefined,
  );
  const shownResult = () => s.selectedRun()?.result ?? s.testResult();
  const highlight = createMemo(() => highlightForRun(shownResult()));
  const dirty = createMemo(() => {
    const saved = s.saved();
    const current = s.draft();
    if (!saved || !current) return false;
    // Saved steps that cannot be read are not what the canvas shows: saving replaces them.
    if (saved.problem) return true;
    return !sameDefinition(current, saved.definition);
  });
  /** True once the workflow holds as many steps as it may. */
  const full = () => !!s.draft() && atStepLimit(s.draft()!);
  return {
    issues,
    warnings,
    layout,
    selectedNode,
    shownResult,
    highlight,
    dirty,
    full,
  };
}

export type EditorViews = ReturnType<typeof createEditorViews>;

/**
 * State of the Routing page: the saved workflow, the draft being edited on
 * the canvas, the selection and the run whose path is lit up.
 */
export function createWorkflowEditor(agentName: () => string, options: WorkflowEditorOptions = {}) {
  const s = createEditorState(agentName);
  const views = createEditorViews(s, options);
  return {
    state: s.state,
    saved: s.saved,
    loading: s.loading,
    connections: s.connections,
    draft: s.draft,
    busy: s.busy,
    selectedId: s.selectedId,
    selectedRun: s.selectedRun,
    testResult: s.testResult,
    undoNotice: s.undo,
    refetch: s.refetch,
    refetchRuns: s.refetchRuns,
    refetchConnections: s.refetchConnections,
    ...views,
    ...createRunViews(s, agentName),
    ...createEditActions(s),
    ...createSaveActions(s, agentName, views),
    ...createRunActions(s, agentName),
  };
}

export type WorkflowEditor = ReturnType<typeof createWorkflowEditor>;
