import {
  createWorkflowFromTemplate,
  findWorkflowNode,
  type WorkflowDefinition,
  type WorkflowNode,
  type WorkflowRunRecord,
  type WorkflowTemplateId,
} from 'manifest-shared';
import { saveWorkflow, testWorkflow } from './api.js';
import { toast } from './toast-store.js';
import { nodeLabel } from './workflow-display.js';
import type { EditorState, EditorViews } from './workflow-editor.js';
import {
  connectPort,
  disconnectPort,
  insertNode,
  removeNode,
  swapBranches,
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
    change: (id: string, patch: Partial<WorkflowNode>) =>
      withDraft((draft) => reshape(draft, updateNode(draft, id, patch))),
    swap: (id: string) => withDraft((draft) => s.edit(swapBranches(draft, id))),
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
    /** Replaces the draft with a ready-made workflow. Nothing is saved yet. */
    applyTemplate(id: WorkflowTemplateId) {
      s.edit(
        createWorkflowFromTemplate(id),
        'The template replaced the steps on the canvas. Nothing is saved yet.',
      );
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

const UNFINISHED = 'Finish the steps marked on the canvas';

/** Writes a workflow for the key on screen. Undefined when nothing was written. */
function createPersist(s: EditorState, agentName: () => string) {
  return async (definition: WorkflowDefinition, turnOn: boolean) => {
    if (s.busy() || s.loading()) return undefined;
    const name = agentName();
    s.setBusy('save');
    try {
      // The date the workflow was loaded with: a save someone else made since is not overwritten.
      const loadedAt = s.saved()?.updated_at ?? null;
      const saved = await saveWorkflow(name, definition, turnOn, loadedAt);
      // The answer of a key the page has left since belongs to no canvas.
      return name === agentName() ? saved : undefined;
    } catch {
      // fetchMutate already showed the error (a 409 says to reload): the draft stays.
      return undefined;
    } finally {
      s.setBusy(null);
    }
  };
}

/** The two things a save can write: the draft, or the saved workflow with its switch moved. */
function createWriters(s: EditorState, agentName: () => string) {
  const persist = createPersist(s, agentName);
  return {
    /** Saves the draft, with the switch where `turnOn` puts it. */
    async saveDraft(turnOn: boolean, message: string) {
      const current = s.draft();
      if (!current) return;
      const saved = await persist(current, turnOn);
      if (!saved) return;
      s.mutate(saved);
      s.setDraft(saved.definition);
      s.setUndo(null);
      toast.success(message);
    },
    /** Moves the switch for the workflow as it was last saved. The draft is left alone. */
    async switchSaved(turnOn: boolean, message: string) {
      const current = s.saved();
      if (!current) return;
      const kept = s.draft();
      const saved = await persist(current.definition, turnOn);
      if (!saved) return;
      s.mutate(saved);
      // Loading a saved workflow replaces the draft: unsaved changes stay on the canvas.
      s.setDraft(kept);
      toast.success(message);
    },
  };
}

/** Saving the draft and switching the workflow on or off. */
export function createSaveActions(s: EditorState, agentName: () => string, views: EditorViews) {
  const { saveDraft, switchSaved } = createWriters(s, agentName);
  return {
    // Saving keeps the switch where it is. A workflow that is on must stay complete.
    save: () => {
      if (views.enabled() && views.issues().length > 0) {
        toast.error(`${UNFINISHED}, or switch the workflow off first.`);
        return;
      }
      return saveDraft(views.enabled(), 'Workflow saved');
    },
    /** Saves the draft and switches it on in one go. */
    saveAndEnable: () => {
      if (views.issues().length > 0) {
        toast.error(`${UNFINISHED} before switching the workflow on.`);
        return;
      }
      return saveDraft(true, 'Workflow saved and switched on');
    },
    /** The switch never saves the draft: it turns the saved workflow on or off. */
    toggle: () => {
      if (views.enabled()) return switchSaved(false, 'Workflow switched off');
      if (s.saved()?.problem) {
        toast.error('The saved workflow cannot be read. Save the steps on the canvas first.');
        return;
      }
      const dirty = views.dirty();
      if (views.savedIssues().length > 0) {
        toast.error(
          dirty
            ? 'The saved workflow is not complete. Finish your changes, then save and switch on.'
            : `${UNFINISHED} before switching the workflow on.`,
        );
        return;
      }
      return switchSaved(
        true,
        dirty
          ? 'The saved workflow is on. Your unsaved changes are not live yet.'
          : 'Workflow switched on',
      );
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
