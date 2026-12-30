import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSignal } from 'solid-js';
import {
  WORKFLOW_MAX_NODES,
  createBlockNode,
  createDefaultWorkflow,
  createInferenceNode,
  startNode,
  workflow,
  type WorkflowDefinition,
} from 'manifest-shared';
import {
  api,
  closeEditors,
  connection,
  gated,
  loadedEditor,
  openEditor,
  pending,
  resetApi,
  result,
  run,
  state,
  unfinished,
} from './workflow-editor.helpers';

vi.mock('../../src/services/api.js', async () =>
  (await import('./workflow-editor.mocks')).apiMock(),
);
vi.mock('../../src/services/toast-store.js', async () =>
  (await import('./workflow-editor.mocks')).toastMock(),
);

/** The masking template whose Guardrail step calls a connection of the account. */
const guarded = (id: string): WorkflowDefinition => {
  const definition = unfinished();
  const nodes = definition.nodes.map((node) =>
    node.type === 'guard' ? { ...node, guardrail: { id, provider: 'presidio' as const } } : node,
  );
  return { ...definition, nodes } as WorkflowDefinition;
};

beforeEach(resetApi);
afterEach(closeEditors);

describe('workflow editor: loading', () => {
  it('puts the saved workflow of the key on the canvas', async () => {
    const { editor } = openEditor('my key');
    expect(editor.loading()).toBe(true);
    expect(editor.saved()).toBeUndefined();
    expect(editor.draft()).toBeNull();
    expect(editor.layout()).toBeNull();
    expect(editor.issues()).toEqual([]);
    expect(editor.warnings()).toEqual([]);
    expect(editor.dirty()).toBe(false);
    expect(editor.full()).toBe(false);
    await vi.waitFor(() => expect(editor.draft()).toEqual(createDefaultWorkflow()));
    expect(api.get).toHaveBeenCalledWith('my key', expect.anything());
    expect(editor.loading()).toBe(false);
    expect(editor.saved()).toEqual(state());
    expect(editor.layout()).not.toBeNull();
    expect(editor.dirty()).toBe(false);
  });

  it('shows nothing of a workflow that could not be read', async () => {
    api.get.mockRejectedValue(new Error('offline'));
    const { editor } = openEditor();
    await vi.waitFor(() => expect(editor.state.error).toBeInstanceOf(Error));
    expect(editor.saved()).toBeUndefined();
    expect(editor.draft()).toBeNull();
    expect(editor.dirty()).toBe(false);
  });

  it('counts saved steps that cannot be read as something to save', async () => {
    const { editor } = await loadedEditor(state({ problem: 'Cannot be read' }));
    expect(editor.dirty()).toBe(true);
  });
});

describe('workflow editor: what must be fixed', () => {
  it('lists what the draft lacks', async () => {
    const { editor } = await loadedEditor();
    expect(editor.issues()).toEqual([]);
    editor.add({ nodeId: 'request', port: 'next' }, 'guard');
    expect(editor.issues().map((issue) => issue.code)).toContain('missing_guardrail');
    expect(editor.dirty()).toBe(true);
  });

  it('says a Model step lost its route once the routes of the key are known', async () => {
    const [tierIds, setTierIds] = createSignal<string[] | undefined>(undefined);
    const definition = workflow([startNode('model'), createInferenceNode('model', 'tier-1')]);
    const { editor } = await loadedEditor(state({ definition }), 'demo', { tierIds });
    expect(editor.issues()).toEqual([]);
    setTierIds(['tier-1']);
    expect(editor.issues()).toEqual([]);
    setTierIds([]);
    expect(editor.issues()).toMatchObject([{ nodeId: 'model', code: 'missing_model' }]);
    expect(editor.issues()[0]!.message).toBe(
      'Model: its route no longer exists, choose another one',
    );
  });

  it('says a step lost its connection once the connections are known', async () => {
    const list = pending<unknown[]>();
    api.guardrails.mockReturnValue(list.promise);
    const { editor } = await loadedEditor(state({ definition: guarded('removed') }));
    expect(editor.connections()).toBeUndefined();
    expect(editor.issues()).toEqual([]);
    list.resolve([connection('other')]);
    await vi.waitFor(() => expect(editor.issues()).toHaveLength(1));
    expect(editor.issues()[0]).toMatchObject({ nodeId: 'mask', code: 'missing_guardrail' });
    expect(editor.issues()[0]!.message).toContain('no longer connected');
  });

  it('claims no lost connection when the connections could not be read', async () => {
    api.guardrails.mockRejectedValue(new Error('offline'));
    const { editor } = await loadedEditor(state({ definition: guarded('removed') }));
    await vi.waitFor(() => expect(editor.connections()).toBeNull());
    expect(editor.issues()).toEqual([]);
  });

  it('notes a masking step that nothing restores, without blocking anything', async () => {
    const { editor } = await loadedEditor(state({ definition: guarded('c1') }));
    expect(editor.warnings()).toEqual([]);
    editor.remove('restore');
    expect(editor.warnings()).toMatchObject([{ nodeId: 'mask', code: 'mask_without_restore' }]);
    expect(editor.issues().map((issue) => issue.code)).not.toContain('mask_without_restore');
  });

  it('knows a workflow that holds as many steps as it may', async () => {
    const definition = createDefaultWorkflow();
    while (definition.nodes.length < WORKFLOW_MAX_NODES) {
      definition.nodes.push(createBlockNode(`extra-${definition.nodes.length}`));
    }
    const { editor } = await loadedEditor(state({ definition }));
    expect(editor.full()).toBe(true);
    editor.add({ nodeId: 'request', port: 'next' }, 'block');
    expect(editor.draft()!.nodes).toHaveLength(WORKFLOW_MAX_NODES);
    expect(editor.selectedId()).toBeNull();
  });
});

describe('workflow editor: the selection and the run shown', () => {
  it('gives the selected step of the draft', async () => {
    const { editor } = await loadedEditor(state({ definition: gated() }));
    expect(editor.selectedNode()).toBeUndefined();
    editor.select('refuse');
    expect(editor.selectedNode()).toMatchObject({ id: 'refuse', type: 'block' });
    editor.select('gone');
    expect(editor.selectedNode()).toBeUndefined();
  });

  it('lights the path of a recorded run rather than the last test', async () => {
    const tested = result({ steps: [], outcome: 'blocked' });
    api.test.mockResolvedValue(tested);
    const { editor } = await loadedEditor();
    expect(editor.shownResult()).toBeNull();
    expect(editor.highlight().nodes.size).toBe(0);
    await editor.test('Hello', {});
    expect(editor.shownResult()).toBe(tested);
    const recorded = run('run-1');
    editor.showRun(recorded);
    expect(editor.selectedRun()).toBe(recorded);
    expect(editor.testResult()).toBeNull();
    expect(editor.shownResult()).toBe(recorded.result);
    expect(editor.highlight().nodes.has('request')).toBe(true);
    editor.clearRun();
    expect(editor.shownResult()).toBeNull();
  });
});

describe('workflow editor: the recent requests', () => {
  it('lists the requests of the key, 50 at most', async () => {
    const list = pending<unknown[]>();
    api.runs.mockReturnValue(list.promise);
    const { editor } = await loadedEditor();
    expect(editor.runsLoading()).toBe(true);
    expect(editor.runList()).toEqual([]);
    list.resolve([run('run-1')]);
    await vi.waitFor(() => expect(editor.runList()).toEqual([run('run-1')]));
    expect(api.runs).toHaveBeenCalledExactlyOnceWith('demo', 50);
    expect(editor.runsLoading()).toBe(false);
    expect(editor.runsError()).toBeUndefined();
  });

  it('keeps the list on screen while it is read again', async () => {
    api.runs.mockResolvedValue([run('run-1')]);
    const { editor } = await loadedEditor();
    await vi.waitFor(() => expect(editor.runList()).toHaveLength(1));
    const again = pending<unknown[]>();
    api.runs.mockReturnValue(again.promise);
    void editor.refetchRuns();
    expect(editor.runsLoading()).toBe(false);
    expect(editor.runList()).toEqual([run('run-1')]);
    again.resolve([run('run-2'), run('run-1')]);
    await vi.waitFor(() => expect(editor.runList()).toHaveLength(2));
  });

  it('says why the requests could not be read, and lists none', async () => {
    const failure = new Error('offline');
    api.runs.mockRejectedValue(failure);
    const { editor } = await loadedEditor();
    await vi.waitFor(() => expect(editor.runsError()).toBe(failure));
    expect(editor.runList()).toEqual([]);
    expect(editor.runsLoading()).toBe(false);
  });
});

describe('workflow editor: another key', () => {
  it('takes everything of the key before off the page while the new one loads', async () => {
    api.runs.mockResolvedValue([run('run-1')]);
    const { editor, openKey } = await loadedEditor(state({ definition: gated() }));
    await vi.waitFor(() => expect(editor.runList()).toHaveLength(1));
    editor.select('refuse');
    editor.remove('refuse');
    editor.showRun(run('run-1'));
    expect(editor.undoNotice()).not.toBeNull();

    const other = pending<unknown>();
    const otherRuns = pending<unknown[]>();
    api.get.mockReturnValue(other.promise);
    api.runs.mockReturnValue(otherRuns.promise);
    openKey('other');
    expect(editor.draft()).toBeNull();
    expect(editor.selectedId()).toBeNull();
    expect(editor.undoNotice()).toBeNull();
    expect(editor.selectedRun()).toBeNull();
    expect(editor.loading()).toBe(true);
    // The requests of the key before are not the requests of this one.
    expect(editor.runList()).toEqual([]);
    expect(editor.runsLoading()).toBe(true);

    other.resolve(state());
    otherRuns.resolve([run('run-9')]);
    await vi.waitFor(() => expect(editor.draft()).toEqual(createDefaultWorkflow()));
    await vi.waitFor(() => expect(editor.runList()).toEqual([run('run-9')]));
    expect(editor.dirty()).toBe(false);
  });
});
