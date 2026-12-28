import { createEffect, createMemo, createResource, createSignal, on } from 'solid-js';
import {
  createWorkflowFromTemplate,
  findWorkflowNode,
  workflowIssues,
  type WorkflowDefinition,
  type WorkflowNode,
  type WorkflowRunRecord,
  type WorkflowTemplateId,
  type WorkflowTestResult,
} from 'manifest-shared';
import { getWorkflow, getWorkflowRuns, saveWorkflow, testWorkflow } from './api.js';
import { toast } from './toast-store.js';
import {
  connectPort,
  insertNode,
  removeNode,
  sameDefinition,
  swapBranches,
  updateNode,
  type AddableNodeType,
  type PortRef,
} from './workflow-graph.js';
import { highlightForRun, layoutWorkflow } from './workflow-layout.js';

const RUNS_SHOWN = 15;

/** The saved workflow, the draft being edited, the selection and the run shown. */
function createEditorState(agentName: () => string) {
  const [state, { mutate, refetch }] = createResource(agentName, getWorkflow);
  const [runs, { refetch: refetchRuns }] = createResource(agentName, (name) =>
    getWorkflowRuns(name, RUNS_SHOWN),
  );
  const [draft, setDraft] = createSignal<WorkflowDefinition | null>(null);
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [testResult, setTestResult] = createSignal<WorkflowTestResult | null>(null);
  const [selectedRun, setSelectedRun] = createSignal<WorkflowRunRecord | null>(null);
  const [busy, setBusy] = createSignal<'save' | 'test' | null>(null);

  const clearRun = () => {
    setTestResult(null);
    setSelectedRun(null);
  };
  /** Any change to the flow makes an earlier run's path meaningless. */
  const edit = (next: WorkflowDefinition) => {
    setDraft(next);
    clearRun();
  };

  /** The saved workflow; undefined while it loads and when loading failed. */
  const saved = () => (state.error ? undefined : state());

  createEffect(on(saved, (loaded) => loaded && setDraft(loaded.definition)));
  createEffect(
    on(
      agentName,
      () => {
        setSelectedId(null);
        clearRun();
      },
      { defer: true },
    ),
  );

  return {
    state,
    saved,
    runs,
    draft,
    selectedId,
    testResult,
    selectedRun,
    busy,
    mutate,
    refetch,
    refetchRuns,
    setDraft,
    setSelectedId,
    setTestResult,
    setSelectedRun,
    setBusy,
    clearRun,
    edit,
  };
}

type EditorState = ReturnType<typeof createEditorState>;

/** Values worked out from the state: issues, layout, what is selected or lit. */
function createEditorViews(s: EditorState) {
  const enabled = () => s.saved()?.enabled ?? false;
  const issues = createMemo(() => (s.draft() ? workflowIssues(s.draft()!) : []));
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
    return !sameDefinition(current, saved.definition);
  });
  return { enabled, issues, layout, selectedNode, shownResult, highlight, dirty };
}

/** Changes to the flow on the canvas. Nothing is saved until `save`. */
function createEditActions(s: EditorState) {
  const withDraft = (change: (draft: WorkflowDefinition) => void) => {
    const current = s.draft();
    if (current) change(current);
  };
  return {
    select: s.setSelectedId,
    add: (at: PortRef, type: AddableNodeType) =>
      withDraft((draft) => {
        const result = insertNode(draft, at, type);
        s.edit(result.definition);
        if (result.nodeId) s.setSelectedId(result.nodeId);
      }),
    connect: (at: PortRef, targetId: string) =>
      withDraft((draft) => s.edit(connectPort(draft, at, targetId))),
    change: (id: string, patch: Partial<WorkflowNode>) =>
      withDraft((draft) => s.edit(updateNode(draft, id, patch))),
    swap: (id: string) => withDraft((draft) => s.edit(swapBranches(draft, id))),
    remove: (id: string) =>
      withDraft((draft) => {
        s.edit(removeNode(draft, id));
        s.setSelectedId(null);
      }),
    discard() {
      const saved = s.saved();
      if (!saved) return;
      s.edit(saved.definition);
      s.setSelectedId(null);
    },
    /** Replaces the draft with a ready-made workflow. Nothing is saved yet. */
    applyTemplate(id: WorkflowTemplateId) {
      s.edit(createWorkflowFromTemplate(id));
      s.setSelectedId(null);
      toast.success('Template placed on the canvas. Review it, then save.');
    },
  };
}

/** Saving the draft and switching the workflow on or off. */
function createSaveActions(
  s: EditorState,
  agentName: () => string,
  views: ReturnType<typeof createEditorViews>,
) {
  const persist = async (turnOn: boolean, message: string) => {
    const current = s.draft();
    if (!current || s.busy()) return;
    s.setBusy('save');
    try {
      const saved = await saveWorkflow(agentName(), current, turnOn);
      s.mutate(saved);
      s.setDraft(saved.definition);
      toast.success(message);
    } catch {
      // fetchMutate already showed the error
    } finally {
      s.setBusy(null);
    }
  };
  return {
    // Saving keeps the switch where it is. A workflow that is on must stay complete.
    save: () => {
      if (views.enabled() && views.issues().length > 0) {
        toast.error('Finish the steps marked on the canvas, or switch the workflow off first.');
        return;
      }
      return persist(views.enabled(), 'Workflow saved');
    },
    async toggle() {
      if (views.enabled()) return persist(false, 'Workflow switched off');
      if (views.issues().length > 0) {
        toast.error('Finish the steps marked on the canvas before switching the workflow on.');
        return;
      }
      return persist(true, 'Workflow switched on');
    },
  };
}

/** Test runs and the recorded run whose path is lit on the canvas. */
function createRunActions(s: EditorState, agentName: () => string) {
  return {
    async test(message: string, metadata: Record<string, string>) {
      const current = s.draft();
      if (!current || s.busy()) return;
      s.setBusy('test');
      s.setSelectedRun(null);
      try {
        const input = { definition: current, message, metadata };
        s.setTestResult(await testWorkflow(agentName(), input));
      } catch {
        s.setTestResult(null);
      } finally {
        s.setBusy(null);
      }
    },
    showRun(run: WorkflowRunRecord | null) {
      s.setTestResult(null);
      s.setSelectedRun(run);
    },
    clearRun: s.clearRun,
  };
}

/**
 * State of the workflow page: the saved workflow, the draft being edited on
 * the canvas, the selection and the run whose path is lit up.
 */
export function createWorkflowEditor(agentName: () => string) {
  const s = createEditorState(agentName);
  const views = createEditorViews(s);
  return {
    state: s.state,
    saved: s.saved,
    runs: s.runs,
    draft: s.draft,
    busy: s.busy,
    selectedId: s.selectedId,
    selectedRun: s.selectedRun,
    testResult: s.testResult,
    refetch: s.refetch,
    refetchRuns: s.refetchRuns,
    ...views,
    ...createEditActions(s),
    ...createSaveActions(s, agentName, views),
    ...createRunActions(s, agentName),
  };
}

export type WorkflowEditor = ReturnType<typeof createWorkflowEditor>;
