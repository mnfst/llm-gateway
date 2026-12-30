import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createInferenceNode } from 'manifest-shared';
import WorkflowWorkspace from '../../src/components/workflow/WorkflowWorkspace';
import type { WorkflowEditor } from '../../src/services/workflow-editor';
import { NO_RUN_NAMES } from '../../src/services/workflow-run-names';
import { createSignal } from 'solid-js';
import { definition, issue, page, parts, reset } from './workflow-page.mocks';

vi.mock('../../src/components/workflow/WorkflowCanvas.js', async () =>
  (await import('./workflow-page.mocks')).part('canvas'),
);
vi.mock('../../src/components/workflow/WorkflowInspector.js', async () =>
  (await import('./workflow-page.mocks')).part('inspector'),
);
vi.mock('../../src/components/workflow/WorkflowTestPanel.js', async () =>
  (await import('./workflow-page.mocks')).part('test'),
);
vi.mock('../../src/components/workflow/WorkflowUndoBar.js', async () =>
  (await import('./workflow-page.mocks')).part('undo'),
);

const editor = () => page.editor;
const routing = () => page.routing;
const names = { ...NO_RUN_NAMES };
const [dialogOpen, setDialogOpen] = createSignal(false);
const mount = () =>
  render(() => (
    <WorkflowWorkspace
      agentName="my key"
      editor={editor() as unknown as WorkflowEditor}
      routes={routing().routes}
      names={names}
      dialogOpen={dialogOpen()}
      openBranch={null}
    />
  ));
/** The draft with one more Model step, on the custom route `tier`. */
const withTierStep = (tier: string) => {
  const draft = definition();
  return { ...draft, nodes: [...draft.nodes, createInferenceNode('second', tier)] };
};

beforeEach(() => {
  vi.clearAllMocks();
  reset();
  setDialogOpen(false);
});

describe('WorkflowWorkspace: the canvas', () => {
  it('draws the draft of the editor with the routes of the key, and passes what happens there on', () => {
    mount();
    expect(parts.canvas).toMatchObject({
      definition: editor().draft(),
      layout: { nodes: [] },
      selectedId: null,
      issues: [],
      warnings: [],
      connections: [{ id: 'c1' }],
      highlight: ['request'],
      steps: [],
      catalog: routing().routes.catalog(),
      names,
      busyRoute: null,
      panelWidth: 0,
      insetBottom: 64,
      openBranch: null,
      onSelect: editor().select,
      onAdd: editor().add,
      onConnect: editor().connect,
      onDisconnect: editor().disconnect,
      onChangeModel: routing().pickers.openModel,
    });
    routing().setBusy('default');
    expect(parts.canvas!.busyRoute).toBe('default');
  });

  it('waits on an empty canvas while the steps load', () => {
    editor().setDraft(null);
    mount();
    expect(document.querySelector('.wf-canvas--loading')!.getAttribute('aria-busy')).toBe('true');
    expect(parts.canvas).toBeUndefined();
    editor().setDraft(definition());
    expect(parts.canvas).toBeDefined();
  });

  it('offers to undo the last change that removed something', () => {
    mount();
    expect(parts.undo).toMatchObject({
      notice: null,
      onUndo: editor().undo,
      onDismiss: editor().dismissUndo,
    });
    editor().setUndoNotice({ message: '"Mask" was deleted.' });
    expect(parts.undo!.notice).toEqual({ message: '"Mask" was deleted.' });
  });
});

describe('WorkflowWorkspace: the settings of a step', () => {
  it('open beside the canvas for the selected step, with what is its own', () => {
    editor().setIssues([issue('mask', 'missing_guardrail'), issue('model', 'missing_model')]);
    editor().setWarnings([
      { nodeId: 'mask', code: 'mask_without_restore', message: 'mask' },
      { nodeId: 'model', code: 'mask_without_restore', message: 'model' },
    ]);
    mount();
    expect(parts.inspector).toBeUndefined();
    editor().select('mask');
    expect(parts.inspector).toMatchObject({
      agentName: 'my key',
      node: { id: 'mask', type: 'guard' },
      onAnswer: false,
      afterUnsure: false,
      issues: [issue('mask', 'missing_guardrail')],
      warnings: [{ nodeId: 'mask', code: 'mask_without_restore', message: 'mask' }],
      routes: routing().routes,
      checked: false,
      dirty: true,
      saving: false,
      // Something is left to finish on the canvas: nothing can be saved from the drawer either.
      blocked: true,
      suspended: false,
    });
    expect(parts.canvas!.selectedId).toBe('mask');
  });

  it('tell the canvas how much of it they cover, and nothing once closed', () => {
    mount();
    editor().select('mask');
    expect(parts.canvas!.panelWidth).toBe(0);
    parts.inspector!.onWidth(420);
    expect(parts.canvas!.panelWidth).toBe(420);
    editor().select(null);
    expect(parts.canvas!.panelWidth).toBe(0);
  });

  it('know a step that sits after the model, and a model whose answer a step reads', () => {
    mount();
    editor().select('restore');
    expect(parts.inspector!.onAnswer).toBe(true);
    expect(parts.inspector!.blocked).toBe(false);
    editor().select('model');
    expect(parts.inspector).toMatchObject({ onAnswer: false, checked: true });
  });

  it('leave Escape to a dialog open above them', () => {
    mount();
    editor().select('mask');
    setDialogOpen(true);
    expect(parts.inspector!.suspended).toBe(true);
  });

  it('pass each action on to the editor, for that step', () => {
    mount();
    editor().select('mask');
    parts.inspector!.onChange({ label: 'Renamed' });
    expect(editor().change).toHaveBeenLastCalledWith('mask', { label: 'Renamed' }, undefined);
    parts.inspector!.onChange({ rules: [] }, 'The "x" branch was removed.');
    expect(editor().change).toHaveBeenLastCalledWith(
      'mask',
      { rules: [] },
      'The "x" branch was removed.',
    );
    parts.inspector!.onDelete();
    expect(editor().remove).toHaveBeenCalledExactlyOnceWith('mask');
    editor().setBusy('save');
    expect(parts.inspector!.saving).toBe(true);
    parts.inspector!.onSave();
    expect(editor().save).toHaveBeenCalledTimes(1);
    parts.inspector!.onClose();
    expect(parts.inspector).toBeUndefined();
  });
});

describe('WorkflowWorkspace: the routes a step cannot delete', () => {
  const locked = () => [...parts.inspector!.lockedTiers];

  it('are the ones another step of the canvas sends requests to', () => {
    editor().setDraft(withTierStep('tier-1'));
    mount();
    editor().select('model');
    expect(locked()).toEqual(['tier-1']);
    // Its own route is not held by itself.
    editor().select('second');
    expect(locked()).toEqual([]);
  });

  it('are the ones a saved step sends requests to, which still get them', () => {
    editor().setSaved({ saved: true, definition: withTierStep('tier-2') });
    mount();
    editor().select('model');
    expect(locked()).toEqual(['tier-2']);
  });

  it('are none of the steps worked out for a key that never saved', () => {
    editor().setSaved({ saved: false, definition: withTierStep('tier-2') });
    mount();
    editor().select('model');
    expect(locked()).toEqual([]);
    editor().setSaved(undefined);
    expect(locked()).toEqual([]);
  });
});

describe('WorkflowWorkspace: the test box', () => {
  it('opens from its button, grows with a result, and clears the run when it closes', () => {
    mount();
    expect(parts.test).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Test a request' }));
    expect(parts.test).toMatchObject({
      definition: editor().draft(),
      names,
      result: null,
      running: false,
      onRun: editor().test,
    });
    // Room for the box until it has said how tall it is.
    expect(parts.canvas!.insetBottom).toBe(176);
    parts.test!.onResize(280);
    expect(parts.canvas!.insetBottom).toBe(308);
    editor().setBusy('test');
    expect(parts.test!.running).toBe(true);
    const result = { steps: [{ nodeId: 'request' }, { nodeId: 'mask' }] };
    editor().setTestResult(result);
    expect(parts.test!.result).toBe(result);
    expect(parts.canvas!.steps).toBe(result.steps);
    parts.test!.onClose();
    expect(editor().clearRun).toHaveBeenCalledTimes(1);
    expect(parts.test).toBeUndefined();
    expect(parts.canvas!.insetBottom).toBe(64);
    expect(screen.getByRole('button', { name: 'Test a request' })).toBeDefined();
  });
});
