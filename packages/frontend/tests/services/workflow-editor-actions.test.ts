import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultWorkflow, createWorkflowFromTemplate } from 'manifest-shared';
import {
  api,
  closeEditors,
  gated,
  loadedEditor,
  openEditor,
  pending,
  resetApi,
  result,
  run,
  state,
} from './workflow-editor.helpers';

vi.mock('../../src/services/api.js', async () =>
  (await import('./workflow-editor.mocks')).apiMock(),
);
vi.mock('../../src/services/toast-store.js', async () =>
  (await import('./workflow-editor.mocks')).toastMock(),
);

const gatedEditor = () => loadedEditor(state({ definition: gated() }));
const ids = (editor: { draft: () => { nodes: { id: string }[] } | null }) =>
  editor.draft()!.nodes.map((node) => node.id);

beforeEach(resetApi);
afterEach(closeEditors);

describe('workflow editor: changes on the canvas', () => {
  it('does nothing before the workflow is on the canvas', async () => {
    api.get.mockReturnValue(new Promise(() => {}));
    const { editor } = openEditor();
    editor.add({ nodeId: 'request', port: 'next' }, 'block');
    editor.connect({ nodeId: 'gate', port: 'true' }, 'model');
    editor.disconnect({ nodeId: 'gate', port: 'true' });
    editor.change('gate', { label: 'Renamed' });
    editor.swap('gate');
    editor.remove('gate');
    editor.discard();
    editor.undo();
    await editor.test('Hello', {});
    await editor.save();
    await editor.saveAndEnable();
    await editor.toggle();
    expect(editor.draft()).toBeNull();
    expect(editor.undoNotice()).toBeNull();
    expect(api.save).not.toHaveBeenCalled();
    expect(api.test).not.toHaveBeenCalled();
  });

  it('adds a step on a branch and opens its settings', async () => {
    const { editor } = await gatedEditor();
    editor.showRun(run('run-1'));
    editor.add({ nodeId: 'gate', port: 'false' }, 'guard');
    expect(editor.draft()!.nodes).toHaveLength(5);
    expect(editor.selectedNode()).toMatchObject({ type: 'guard', label: 'New guardrail' });
    expect(editor.undoNotice()).toBeNull();
    // The path of an earlier run means nothing on another flow.
    expect(editor.selectedRun()).toBeNull();
  });

  it('sends a branch to a step that is there, and says what that removed', async () => {
    const { editor } = await gatedEditor();
    editor.select('gate');
    editor.connect({ nodeId: 'gate', port: 'true' }, 'model');
    expect(ids(editor)).toEqual(['request', 'gate', 'model']);
    expect(editor.undoNotice()!.message).toBe('1 step nothing leads to any more was deleted.');
    editor.undo();
    expect(editor.draft()).toEqual(gated());
    expect(editor.selectedId()).toBe('gate');
    expect(editor.undoNotice()).toBeNull();
  });

  it('has nothing to take back when a change removed no step', async () => {
    const { editor } = await gatedEditor();
    editor.change('gate', { label: 'Private?' });
    expect(editor.selectedNode()).toBeUndefined();
    expect(editor.draft()!.nodes[1]!.label).toBe('Private?');
    expect(editor.undoNotice()).toBeNull();
    editor.undo();
    expect(editor.draft()!.nodes[1]!.label).toBe('Private?');
  });

  it('disconnects a branch, which can be taken back', async () => {
    const { editor } = await gatedEditor();
    editor.disconnect({ nodeId: 'gate', port: 'true' });
    expect(ids(editor)).toEqual(['request', 'gate', 'model']);
    expect(editor.draft()!.nodes[1]!.outputs.true).toBeNull();
    expect(editor.undoNotice()!.message).toBe(
      'Branch disconnected. 1 step nothing leads to any more was deleted.',
    );
    editor.dismissUndo();
    expect(editor.undoNotice()).toBeNull();
    expect(ids(editor)).toEqual(['request', 'gate', 'model']);
  });

  it('swaps the branches of a step', async () => {
    const { editor } = await gatedEditor();
    editor.swap('gate');
    expect(editor.draft()!.nodes[1]!.outputs).toEqual({ true: 'model', false: 'refuse' });
    expect(editor.undoNotice()).toBeNull();
  });

  it('deletes a step and says what went with it', async () => {
    const { editor } = await gatedEditor();
    editor.select('refuse');
    editor.remove('refuse');
    expect(ids(editor)).toEqual(['request', 'gate', 'model']);
    expect(editor.selectedId()).toBeNull();
    expect(editor.undoNotice()!.message).toBe('"Block" was deleted.');
    editor.undo();
    expect(editor.selectedId()).toBe('refuse');

    // The If step goes with the branch only it led to.
    editor.remove('gate');
    expect(ids(editor)).toEqual(['request', 'model']);
    expect(editor.undoNotice()!.message).toBe(
      '"If" was deleted. 1 step nothing leads to any more was deleted.',
    );
  });

  it('deletes neither the request nor a step that is not there', async () => {
    const { editor } = await gatedEditor();
    editor.remove('request');
    editor.remove('gone');
    expect(editor.draft()).toEqual(gated());
    expect(editor.undoNotice()).toBeNull();
  });

  it('discards the changes, which can be taken back', async () => {
    const { editor } = await gatedEditor();
    editor.change('gate', { label: 'Private?' });
    editor.select('gate');
    editor.discard();
    expect(editor.draft()).toEqual(gated());
    expect(editor.selectedId()).toBeNull();
    expect(editor.dirty()).toBe(false);
    expect(editor.undoNotice()!.message).toBe('Your changes were discarded.');
    editor.undo();
    expect(editor.draft()!.nodes[1]!.label).toBe('Private?');
    expect(editor.selectedId()).toBe('gate');
  });

  it('replaces the canvas with a template, which can be taken back', async () => {
    const { editor } = await gatedEditor();
    editor.select('gate');
    editor.applyTemplate('masking');
    expect(editor.draft()).toEqual(createWorkflowFromTemplate('masking'));
    expect(editor.selectedId()).toBeNull();
    expect(editor.undoNotice()!.message).toBe(
      'The template replaced the steps on the canvas. Nothing is saved yet.',
    );
    editor.undo();
    expect(editor.draft()).toEqual(gated());
  });
});

describe('workflow editor: test runs', () => {
  it('runs the draft on a message, with the metadata and the headers of the test', async () => {
    const answer = pending<unknown>();
    api.test.mockReturnValue(answer.promise);
    const { editor } = await gatedEditor();
    editor.showRun(run('run-1'));
    const first = editor.test('Hello', { private: 'true' }, { 'x-team': 'legal' });
    expect(editor.busy()).toBe('test');
    expect(editor.selectedRun()).toBeNull();
    // One test at a time.
    await editor.test('Again', {});
    expect(api.test).toHaveBeenCalledExactlyOnceWith('demo', {
      definition: gated(),
      message: 'Hello',
      metadata: { private: 'true' },
      headers: { 'x-team': 'legal' },
    });
    const tested = result();
    answer.resolve(tested);
    await first;
    expect(editor.testResult()).toBe(tested);
    expect(editor.busy()).toBeNull();
  });

  it('sends no header unless the test names one, and shows nothing of a test that failed', async () => {
    api.test.mockResolvedValueOnce(result()).mockRejectedValueOnce(new Error('offline'));
    const { editor } = await loadedEditor();
    await editor.test('Hello', {});
    expect(api.test.mock.calls[0]![1].headers).toEqual({});
    expect(editor.testResult()).not.toBeNull();
    await editor.test('Hello', {});
    expect(editor.testResult()).toBeNull();
    expect(editor.busy()).toBeNull();
  });
});

describe('workflow editor: a draft with nothing saved to go back to', () => {
  it('keeps the draft when the saved workflow is being read again', async () => {
    const { editor } = await loadedEditor();
    editor.applyTemplate('masking');
    api.get.mockReturnValue(new Promise(() => {}));
    void editor.refetch();
    expect(editor.loading()).toBe(true);
    editor.discard();
    await editor.save();
    await editor.toggle();
    expect(editor.draft()).toEqual(createWorkflowFromTemplate('masking'));
    expect(api.save).not.toHaveBeenCalled();
    expect(editor.draft()).not.toEqual(createDefaultWorkflow());
  });
});
