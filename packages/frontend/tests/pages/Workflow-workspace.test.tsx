import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { api, customProviders, issue, models, page, parts, reset } from './workflow-page.mocks';

vi.mock('@solidjs/router', async () => (await import('./workflow-page.mocks')).routerMock());
vi.mock('../../src/services/api.js', async () => (await import('./workflow-page.mocks')).apiMock());
vi.mock('../../src/services/sse.js', async () => (await import('./workflow-page.mocks')).sseMock());
vi.mock('../../src/services/workflow-editor.js', async () =>
  (await import('./workflow-page.mocks')).editorMock(),
);
vi.mock('../../src/components/workflow/WorkflowCanvas.jsx', async () =>
  (await import('./workflow-page.mocks')).part('canvas'),
);
vi.mock('../../src/components/workflow/WorkflowInspector.jsx', async () =>
  (await import('./workflow-page.mocks')).part('inspector'),
);
vi.mock('../../src/components/workflow/WorkflowToolbar.jsx', async () =>
  (await import('./workflow-page.mocks')).part('toolbar'),
);
vi.mock('../../src/components/workflow/WorkflowRuns.jsx', async () =>
  (await import('./workflow-page.mocks')).part('runs'),
);
vi.mock('../../src/components/workflow/WorkflowReviews.jsx', () => ({
  WorkflowReviews: () => null,
}));
vi.mock('../../src/components/workflow/WorkflowTestPanel.jsx', async () =>
  (await import('./workflow-page.mocks')).part('test'),
);
vi.mock('../../src/components/workflow/WorkflowUndoBar.jsx', async () =>
  (await import('./workflow-page.mocks')).part('undo'),
);
vi.mock('../../src/components/workflow/WorkflowLeaveGuard.jsx', async () =>
  (await import('./workflow-page.mocks')).part('leave'),
);
vi.mock('../../src/components/RequestDrawer.jsx', async () =>
  (await import('./workflow-page.mocks')).part('request'),
);
vi.mock('../../src/components/ModelPickerModal.jsx', async () =>
  (await import('./workflow-page.mocks')).part('picker'),
);

import Workflow from '../../src/pages/Workflow';

const editor = () => page.editor;
/** Renders the page and waits for the models of the key. */
const mount = async () => {
  render(() => <Workflow />);
  await waitFor(() => expect(parts.runs!.models).toEqual(models));
};

beforeEach(() => {
  vi.clearAllMocks();
  reset();
  api.models.mockResolvedValue(models);
  api.providers.mockResolvedValue([{ id: 'p1' }]);
  api.custom.mockResolvedValue(customProviders);
});

describe('Workflow page: the canvas', () => {
  it('draws the draft of the editor, and passes what happens there on', async () => {
    await mount();
    expect(parts.canvas).toMatchObject({
      definition: editor().draft(),
      layout: { nodes: [] },
      selectedId: null,
      issues: [],
      warnings: [],
      connections: [{ id: 'c1' }],
      highlight: ['request'],
      steps: [],
      models,
      customProviders,
      panelWidth: 0,
      insetBottom: 64,
      openBranch: null,
      onSelect: editor().select,
      onAdd: editor().add,
      onConnect: editor().connect,
      onDisconnect: editor().disconnect,
    });
  });

  it('offers to undo the last change that removed something', async () => {
    await mount();
    expect(parts.undo).toMatchObject({
      notice: null,
      onUndo: editor().undo,
      onDismiss: editor().dismissUndo,
    });
    editor().setUndoNotice({ message: '"Mask" was deleted.' });
    expect(parts.undo!.notice).toEqual({ message: '"Mask" was deleted.' });
  });
});

describe('Workflow page: the settings of a step', () => {
  it('open beside the canvas for the selected step, with what is its own', async () => {
    editor().setIssues([issue('mask', 'missing_guardrail'), issue('model', 'missing_model')]);
    editor().setWarnings([
      { nodeId: 'mask', code: 'mask_without_restore', message: 'mask' },
      { nodeId: 'model', code: 'mask_without_restore', message: 'model' },
    ]);
    await mount();
    expect(parts.inspector).toBeUndefined();
    editor().select('mask');
    expect(parts.inspector).toMatchObject({
      node: { id: 'mask', type: 'guard' },
      onAnswer: false,
      afterUnsure: false,
      issues: [issue('mask', 'missing_guardrail')],
      warnings: [{ nodeId: 'mask', code: 'mask_without_restore', message: 'mask' }],
      models,
      customProviders,
      dirty: true,
      saving: false,
      suspended: false,
    });
    expect(parts.canvas!.selectedId).toBe('mask');
  });

  it('tell the canvas how much of it they cover, and nothing once closed', async () => {
    await mount();
    editor().select('mask');
    expect(parts.canvas!.panelWidth).toBe(0);
    parts.inspector!.onWidth(420);
    expect(parts.canvas!.panelWidth).toBe(420);
    editor().select(null);
    expect(parts.canvas!.panelWidth).toBe(0);
  });

  it('know a step that sits after the model', async () => {
    await mount();
    editor().select('restore');
    expect(parts.inspector!.onAnswer).toBe(true);
    editor().setDraft(null);
    expect(parts.inspector).toBeUndefined();
  });

  it('pass each action on to the editor, for that step', async () => {
    await mount();
    editor().select('mask');
    parts.inspector!.onChange({ label: 'Renamed' });
    expect(editor().change).toHaveBeenCalledExactlyOnceWith('mask', { label: 'Renamed' });
    parts.inspector!.onSwap();
    expect(editor().swap).toHaveBeenCalledExactlyOnceWith('mask');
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

describe('Workflow page: the test box', () => {
  it('opens from its button, grows with a result, and clears the run when it closes', async () => {
    await mount();
    expect(parts.test).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Test workflow' }));
    expect(parts.test).toMatchObject({
      definition: editor().draft(),
      models,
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
    expect(screen.getByRole('button', { name: 'Test workflow' })).toBeDefined();
  });
});
