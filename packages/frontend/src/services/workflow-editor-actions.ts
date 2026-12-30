import {
  findWorkflowNode,
  type WorkflowDefinition,
  type WorkflowNode,
  type WorkflowRunRecord,
  type WorkflowState,
} from 'manifest-shared';
import { resetWorkflow, saveWorkflow, testWorkflow } from './api.js';
import { toast } from './toast-store.js';
import { nodeLabel } from './workflow-display.js';
import type { EditorState, EditorViews } from './workflow-editor.js';
import {
  connectPort,
  disconnectPort,
  insertNode,
  removeNode,
  updateNode,
  type AddableNodeType,
  type PortRef,
} from './workflow-graph.js';
import { plural } from './workflow-run-display.js';

/** "2 steps nothing leads to any more were deleted." Empty when none was. */
function droppedNote(count: number): string {
  if (count <= 0) return '';
  return `${plural(count, 'step')} nothing leads to any more ${count === 1 ? 'was' : 'were'} deleted.`;
}

function join(...sentences: string[]): string {
  return sentences.filter(Boolean).join(' ');
}

/** How many steps a change took off the canvas. */
function dropped(before: WorkflowDefinition, after: WorkflowDefinition): number {
  return before.nodes.length - after.nodes.length;
}

/** Changes to the flow on the canvas. Nothing is saved until `save`. */
export function createEditActions(s: EditorState) {
  const withDraft = (change: (draft: WorkflowDefinition) => void) => {
    const current = s.draft();
    if (current) change(current);
  };
  /** A change that may have dropped steps: it can be taken back when it did. */
  const reshape = (draft: WorkflowDefinition, next: WorkflowDefinition, said = '') => {
    const note = join(said, droppedNote(dropped(draft, next)));
    s.edit(next, note || undefined);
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
      withDraft((draft) => reshape(draft, connectPort(draft, at, targetId))),
    disconnect: (at: PortRef) =>
      withDraft((draft) => reshape(draft, disconnectPort(draft, at), 'Branch disconnected.')),
    /** `said` names a change worth taking back (a branch removed), whatever it dropped. */
    change: (id: string, patch: Partial<WorkflowNode>, said = '') =>
      withDraft((draft) => reshape(draft, updateNode(draft, id, patch), said)),
    remove: (id: string) =>
      withDraft((draft) => {
        const node = findWorkflowNode(draft, id);
        const next = removeNode(draft, id);
        if (!node || next === draft) return;
        const said = `"${nodeLabel(node)}" was deleted.`;
        s.edit(next, join(said, droppedNote(dropped(draft, next) - 1)));
        s.setSelectedId(null);
      }),
    ...createCanvasActions(s),
  };
}

/** Changes that replace everything on the canvas, and the way to take a change back. */
function createCanvasActions(s: EditorState) {
  return {
    discard() {
      const saved = s.saved();
      if (!saved) return;
      s.edit(saved.definition, 'Your changes were discarded.');
      s.setSelectedId(null);
    },
    /** Takes the last change back, when it said it could be. */
    undo() {
      const last = s.undo();
      if (!last) return;
      s.edit(last.definition);
      s.setSelectedId(last.selectedId);
    },
    dismissUndo: () => s.setUndo(null),
  };
}

const UNFINISHED = 'Finish the steps marked on the canvas before you save.';

/**
 * Runs one write for the key on screen. Undefined when nothing was written, or
 * when the page has left the key since: its answer belongs to no canvas.
 */
function createWrite(s: EditorState, agentName: () => string) {
  return async (write: (name: string) => Promise<WorkflowState>) => {
    if (s.busy() || s.loading()) return undefined;
    const name = agentName();
    s.setBusy('save');
    try {
      const state = await write(name);
      return name === agentName() ? state : undefined;
    } catch {
      // fetchMutate already showed the error (a 409 says to reload): the draft stays.
      return undefined;
    } finally {
      s.setBusy(null);
    }
  };
}

/** Saving the steps on the canvas, and going back to the routing without steps. */
export function createSaveActions(s: EditorState, agentName: () => string, views: EditorViews) {
  const write = createWrite(s, agentName);
  /** What the server answered is what the canvas shows from now on. */
  const show = (state: WorkflowState, message: string) => {
    s.mutate(state);
    s.setDraft(state.definition);
    s.setUndo(null);
    toast.success(message);
  };
  return {
    /** Saves the draft: the requests of the key follow it from then on. */
    async save() {
      const current = s.draft();
      if (!current) return;
      if (views.issues().length > 0) {
        toast.error(UNFINISHED);
        return;
      }
      // The date the steps were loaded with: a save someone else made since is not overwritten.
      const loadedAt = s.saved()?.updated_at ?? null;
      const state = await write((name) => saveWorkflow(name, current, loadedAt));
      if (state) show(state, 'Routing saved');
    },
    /** Deletes the saved steps. The canvas shows what the key is left with. */
    async reset() {
      if (!s.saved()?.saved) return;
      const state = await write(resetWorkflow);
      if (!state) return;
      s.setSelectedId(null);
      s.clearRun();
      show(state, 'Routing reset');
    },
  };
}

/** Test runs and the recorded run whose path is lit on the canvas. */
export function createRunActions(s: EditorState, agentName: () => string) {
  return {
    async test(
      message: string,
      metadata: Record<string, string>,
      headers: Record<string, string> = {},
    ) {
      const current = s.draft();
      if (!current || s.busy()) return;
      s.setBusy('test');
      s.setSelectedRun(null);
      try {
        const input = { definition: current, message, metadata, headers };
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
