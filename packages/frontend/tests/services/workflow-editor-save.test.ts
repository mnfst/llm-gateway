import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultWorkflow } from 'manifest-shared';
import {
  LOADED,
  api,
  closeEditors,
  gated,
  loadedEditor,
  pending,
  resetApi,
  run,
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
/** A finished change: one more way to refuse a request. */
const edit = (editor: { add: (at: { nodeId: string; port: string }, type: 'block') => void }) =>
  editor.add({ nodeId: 'request', port: 'next' }, 'block');

beforeEach(resetApi);
afterEach(closeEditors);

describe('workflow editor: save', () => {
  it('saves the draft with the date it was loaded with', async () => {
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
    expect(api.save).toHaveBeenCalledExactlyOnceWith('demo', draft, LOADED);
    answer.resolve(state({ definition: draft, updated_at: SAVED_AT }));
    await saving;
    expect(editor.busy()).toBeNull();
    expect(editor.dirty()).toBe(false);
    expect(editor.undoNotice()).toBeNull();
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Routing saved');
    // The next save carries the date of this one.
    edit(editor);
    api.save.mockResolvedValue(state());
    await editor.save();
    expect(api.save.mock.lastCall![2]).toBe(SAVED_AT);
  });

  it('sends no date for steps that were never saved', async () => {
    api.save.mockResolvedValue(state());
    const { editor } = await loadedEditor(state({ saved: false, updated_at: null }));
    edit(editor);
    await editor.save();
    expect(api.save.mock.lastCall![2]).toBeNull();
  });

  it('does not save a draft that has something left to finish', async () => {
    const { editor } = await loadedEditor();
    editor.add({ nodeId: 'request', port: 'next' }, 'guard');
    await editor.save();
    expect(api.save).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      'Finish the steps marked on the canvas before you save.',
    );
  });

  it('keeps the draft when the save is refused', async () => {
    api.save.mockRejectedValue(new Error('These steps were changed since you opened them.'));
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
});

describe('workflow editor: reset', () => {
  it('deletes the saved steps and shows what the key is left with', async () => {
    const left = state({ saved: false, updated_at: null });
    api.reset.mockResolvedValue(left);
    const { editor } = await loadedEditor(state({ definition: gated() }));
    editor.select('gate');
    editor.showRun(run('run-1'));
    editor.remove('refuse');
    await editor.reset();
    expect(api.reset).toHaveBeenCalledExactlyOnceWith('demo');
    expect(editor.draft()).toEqual(createDefaultWorkflow());
    expect(editor.saved()).toEqual(left);
    expect(editor.dirty()).toBe(false);
    expect(editor.selectedId()).toBeNull();
    expect(editor.selectedRun()).toBeNull();
    expect(editor.undoNotice()).toBeNull();
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Routing reset');
  });

  it('has nothing to delete when nothing was saved', async () => {
    const { editor } = await loadedEditor(state({ saved: false, updated_at: null }));
    await editor.reset();
    expect(api.reset).not.toHaveBeenCalled();
  });

  it('leaves the canvas alone when the reset is refused', async () => {
    api.reset.mockRejectedValue(new Error('offline'));
    const { editor } = await loadedEditor(state({ definition: gated() }));
    editor.select('gate');
    await editor.reset();
    expect(editor.draft()).toEqual(gated());
    expect(editor.selectedId()).toBe('gate');
    expect(toast.success).not.toHaveBeenCalled();
  });
});
