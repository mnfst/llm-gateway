import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultWorkflow, createWorkflowFromTemplate } from 'manifest-shared';
import {
  LOADED,
  api,
  closeEditors,
  loadedEditor,
  pending,
  resetApi,
  state,
  toast,
  unfinished,
} from './workflow-editor.helpers';

vi.mock('../../src/services/api.js', async () =>
  (await import('./workflow-editor.mocks')).apiMock(),
);
vi.mock('../../src/services/toast-store.js', async () =>
  (await import('./workflow-editor.mocks')).toastMock(),
);

const SAVED_AT = '2026-03-04T05:06:07.008Z';
const masking = () => createWorkflowFromTemplate('masking');
/** A finished change: one more way to refuse a request. */
const edit = (editor: { add: (at: { nodeId: string; port: string }, type: 'block') => void }) =>
  editor.add({ nodeId: 'request', port: 'next' }, 'block');

beforeEach(resetApi);
afterEach(closeEditors);

describe('workflow editor: save', () => {
  it('saves the draft with the switch where it is, and the date it was loaded with', async () => {
    const answer = pending<unknown>();
    api.save.mockReturnValue(answer.promise);
    const { editor } = await loadedEditor();
    edit(editor);
    const draft = editor.draft()!;
    editor.remove(editor.selectedId()!);
    editor.undo();
    const saving = editor.save();
    expect(editor.busy()).toBe('save');
    // One save at a time.
    await editor.save();
    expect(api.save).toHaveBeenCalledExactlyOnceWith('demo', draft, false, LOADED);
    answer.resolve(state({ definition: draft, updated_at: SAVED_AT }));
    await saving;
    expect(editor.busy()).toBeNull();
    expect(editor.dirty()).toBe(false);
    expect(editor.undoNotice()).toBeNull();
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Workflow saved');
    // The next save carries the date of this one.
    edit(editor);
    api.save.mockResolvedValue(state());
    await editor.save();
    expect(api.save.mock.lastCall![3]).toBe(SAVED_AT);
  });

  it('sends no date for a workflow that was never saved', async () => {
    api.save.mockResolvedValue(state());
    const { editor } = await loadedEditor(state({ saved: false, updated_at: null }));
    edit(editor);
    await editor.save();
    expect(api.save.mock.lastCall![3]).toBeNull();
  });

  it('keeps a workflow that is on complete: an unfinished draft is not saved', async () => {
    const { editor } = await loadedEditor(state({ enabled: true }));
    editor.applyTemplate('masking');
    await editor.save();
    expect(api.save).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      'Finish the steps marked on the canvas, or switch the workflow off first.',
    );
  });

  it('saves an unfinished draft of a workflow that is off', async () => {
    api.save.mockResolvedValue(state({ definition: masking() }));
    const { editor } = await loadedEditor();
    editor.applyTemplate('masking');
    await editor.save();
    expect(api.save).toHaveBeenCalledExactlyOnceWith('demo', masking(), false, LOADED);
  });

  it('keeps the draft when the save is refused', async () => {
    api.save.mockRejectedValue(new Error('This workflow was changed since you opened it.'));
    const { editor } = await loadedEditor();
    edit(editor);
    const draft = editor.draft();
    await editor.save();
    expect(editor.draft()).toBe(draft);
    expect(editor.dirty()).toBe(true);
    expect(editor.busy()).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('puts the answer of a key the page has left on no canvas', async () => {
    const answer = pending<unknown>();
    api.save.mockReturnValue(answer.promise);
    const { editor, openKey } = await loadedEditor();
    edit(editor);
    const saving = editor.save();
    api.get.mockResolvedValue(state({ definition: unfinished() }));
    openKey('other');
    answer.resolve(state());
    await saving;
    expect(toast.success).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(editor.draft()).toEqual(unfinished()));
  });

  it('saves and switches on in one go, once the draft is complete', async () => {
    api.save.mockResolvedValue(state({ enabled: true }));
    const { editor } = await loadedEditor();
    editor.applyTemplate('masking');
    await editor.saveAndEnable();
    expect(api.save).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      'Finish the steps marked on the canvas before switching the workflow on.',
    );
    editor.undo();
    edit(editor);
    const draft = editor.draft()!;
    await editor.saveAndEnable();
    expect(api.save).toHaveBeenCalledExactlyOnceWith('demo', draft, true, LOADED);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Workflow saved and switched on');
    expect(editor.enabled()).toBe(true);
  });
});

describe('workflow editor: the switch', () => {
  it('switches the saved workflow off, and leaves the draft alone', async () => {
    api.save.mockResolvedValue(state({ enabled: false }));
    const { editor } = await loadedEditor(state({ enabled: true }));
    edit(editor);
    const draft = editor.draft();
    await editor.toggle();
    expect(api.save).toHaveBeenCalledExactlyOnceWith(
      'demo',
      createDefaultWorkflow(),
      false,
      LOADED,
    );
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Workflow switched off');
    expect(editor.enabled()).toBe(false);
    expect(editor.draft()).toBe(draft);
    expect(editor.dirty()).toBe(true);
  });

  it('switches the saved workflow on', async () => {
    api.save.mockResolvedValue(state({ enabled: true }));
    const { editor } = await loadedEditor();
    await editor.toggle();
    expect(api.save).toHaveBeenCalledExactlyOnceWith('demo', createDefaultWorkflow(), true, LOADED);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Workflow switched on');
  });

  it('says the changes on the canvas are not live when it switches the saved version on', async () => {
    api.save.mockResolvedValue(state({ enabled: true }));
    const { editor } = await loadedEditor();
    editor.applyTemplate('masking');
    await editor.toggle();
    expect(api.save).toHaveBeenCalledExactlyOnceWith('demo', createDefaultWorkflow(), true, LOADED);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      'The saved workflow is on. Your unsaved changes are not live yet.',
    );
    expect(editor.draft()).toEqual(masking());
  });

  it('does not switch on a saved workflow that is not complete', async () => {
    const { editor } = await loadedEditor(state({ definition: unfinished() }));
    await editor.toggle();
    expect(toast.error).toHaveBeenLastCalledWith(
      'Finish the steps marked on the canvas before switching the workflow on.',
    );
    edit(editor);
    await editor.toggle();
    expect(toast.error).toHaveBeenLastCalledWith(
      'The saved workflow is not complete. Finish your changes, then save and switch on.',
    );
    expect(api.save).not.toHaveBeenCalled();
  });

  it('does not switch on saved steps that cannot be read', async () => {
    const { editor } = await loadedEditor(state({ problem: 'Cannot be read' }));
    await editor.toggle();
    expect(api.save).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      'The saved workflow cannot be read. Save the steps on the canvas first.',
    );
  });

  it('says nothing when the switch could not be moved', async () => {
    api.save.mockRejectedValue(new Error('offline'));
    const { editor } = await loadedEditor();
    await editor.toggle();
    expect(toast.success).not.toHaveBeenCalled();
    expect(editor.enabled()).toBe(false);
  });
});
