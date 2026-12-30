import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import type { WorkflowDefinition } from 'manifest-shared';
import {
  api,
  customProviders,
  definition,
  issue,
  models,
  navigate,
  openKey,
  page,
  parts,
  raisePing,
  reset,
  route,
} from './workflow-page.mocks';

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
/** Opens the settings of a step, then the model picker from them. */
const openPicker = async (stepId: string) => {
  editor().select(stepId);
  parts.inspector!.onPickModel();
  await screen.findByTestId('picker');
  return parts.picker!;
};

beforeEach(() => {
  vi.clearAllMocks();
  reset();
  api.models.mockResolvedValue(models);
  api.providers.mockResolvedValue([{ id: 'p1' }]);
  api.custom.mockResolvedValue(customProviders);
});

describe('Workflow page', () => {
  it('reads the workflow and the models of the key named in the address', async () => {
    await mount();
    expect(editor().agentName()).toBe('my key');
    expect(api.models).toHaveBeenCalledExactlyOnceWith('my key');
    expect(api.providers).toHaveBeenCalledExactlyOnceWith('my key');
    expect(api.custom).toHaveBeenCalledExactlyOnceWith('my key');
  });

  it('gives the toolbar the state and the actions of the editor', async () => {
    await mount();
    expect(parts.toolbar).toMatchObject({
      enabled: true,
      dirty: true,
      saved: true,
      saving: false,
      loading: false,
      issues: [],
      warnings: [],
      onDiscard: editor().discard,
      onTemplate: editor().applyTemplate,
      onWarning: editor().select,
    });
    editor().setBusy('save');
    expect(parts.toolbar!.saving).toBe(true);
    parts.toolbar!.onSave();
    expect(editor().save).toHaveBeenCalledTimes(1);
    parts.toolbar!.onSaveAndEnable();
    expect(editor().saveAndEnable).toHaveBeenCalledTimes(1);
    parts.toolbar!.onToggle();
    expect(editor().toggle).toHaveBeenCalledTimes(1);
  });

  it('opens the settings of the step a thing to finish names', async () => {
    await mount();
    parts.toolbar!.onIssue(issue('mask', 'missing_guardrail'));
    expect(editor().selectedId()).toBe('mask');
    expect(parts.canvas!.openBranch).toBeNull();
    // A branch issue without its branch is finished from the step too.
    parts.toolbar!.onIssue(issue('model', 'dangling_output'));
    expect(editor().selectedId()).toBe('model');
  });

  it('opens the menu of an open branch instead, with no step selected', async () => {
    await mount();
    editor().select('mask');
    parts.toolbar!.onIssue({ ...issue('model', 'dangling_output'), port: 'out' });
    expect(editor().selectedId()).toBeNull();
    expect(parts.canvas!.openBranch).toEqual({ nodeId: 'model', port: 'out' });
  });

  it('lists the latest requests of the key, with the steps the canvas still has', async () => {
    await mount();
    expect(parts.runs).toMatchObject({
      runs: [{ id: 'run-1' }],
      loading: false,
      error: undefined,
      enabled: true,
      models,
      selectedId: 'run-1',
      requestsHref: '/keys/my%20key/requests',
      onSelect: editor().showRun,
    });
    expect([...parts.runs!.stepIds]).toEqual(
      editor()
        .draft()!
        .nodes.map((node) => node.id),
    );
  });

  it('waits on an empty canvas while the workflow loads, and lists nothing that failed to load', async () => {
    editor().setDraft(null);
    editor().saved = () => undefined;
    editor().selectedRun = () => null;
    api.custom.mockRejectedValue(new Error('offline'));
    await mount();
    expect(document.querySelector('.wf-canvas--loading')!.getAttribute('aria-busy')).toBe('true');
    expect(parts.canvas).toBeUndefined();
    expect(parts.toolbar!.saved).toBe(false);
    expect(parts.runs!.selectedId).toBeNull();
    expect([...parts.runs!.stepIds]).toEqual([]);
    editor().setDraft(definition());
    expect(parts.canvas!.customProviders).toEqual([]);
  });

  it('offers to try again when the workflow cannot be read', () => {
    editor().state.error = new Error('The workflow could not be loaded');
    render(() => <Workflow />);
    expect(screen.getByRole('alert').textContent).toContain('The workflow could not be loaded');
    expect(parts.toolbar).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(editor().refetch).toHaveBeenCalledTimes(1);
  });

  it('lists a new request of the key as soon as the gateway reports one', async () => {
    await mount();
    expect(editor().refetchRuns).not.toHaveBeenCalled();
    raisePing();
    expect(editor().refetchRuns).toHaveBeenCalledTimes(1);
    parts.runs!.onRefresh();
    expect(editor().refetchRuns).toHaveBeenCalledTimes(2);
  });

  it('asks before the page is left with changes that are not saved', async () => {
    await mount();
    expect(parts.leave!.dirty).toBe(true);
  });
});

describe('Workflow page: the request of a run', () => {
  it('opens beside the page, and closes', async () => {
    await mount();
    expect(parts.request).toBeUndefined();
    parts.runs!.onOpenRequest('req-1');
    await screen.findByTestId('request');
    expect(parts.request!.messageId).toBe('req-1');
    parts.request!.onClose();
    expect(parts.request).toBeUndefined();
  });

  it('keeps Escape away from the settings of a step while it is open', async () => {
    await mount();
    editor().select('mask');
    expect(parts.inspector!.suspended).toBe(false);
    parts.runs!.onOpenRequest('req-1');
    expect(parts.inspector!.suspended).toBe(true);
  });

  it('closes when another key is opened', async () => {
    await mount();
    parts.runs!.onOpenRequest('req-1');
    await screen.findByTestId('request');
    openKey('other');
    expect(parts.request).toBeUndefined();
    expect(parts.runs!.requestsHref).toBe('/keys/other/requests');
  });
});

describe('Workflow page: the model of a step', () => {
  it('opens the picker on the model the step has, under an id no tier can have', async () => {
    await mount();
    expect(parts.picker).toBeUndefined();
    const picker = await openPicker('model');
    expect(picker).toMatchObject({
      tierId: 'workflow-step:model',
      agentName: 'my key',
      models,
      customProviders,
      connectedProviders: [{ id: 'p1' }],
    });
    expect(picker.tiers).toEqual([
      {
        id: 'workflow-step:model',
        agent_id: '',
        tier: 'workflow-step:model',
        override_route: route,
        auto_assigned_route: null,
        fallback_routes: null,
        updated_at: '',
      },
    ]);
  });

  it('gives the chosen model to the step, as an API key unless told otherwise, and closes', async () => {
    await mount();
    const picker = await openPicker('model');
    picker.onSelect(picker.tierId, 'gpt-x', 'openai', 'subscription');
    expect(editor().change).toHaveBeenCalledExactlyOnceWith('model', {
      route: { provider: 'openai', authType: 'subscription', model: 'gpt-x', keyLabel: null },
      source: 'model',
    });
    expect(parts.picker).toBeUndefined();
    const again = await openPicker('model');
    again.onSelect(again.tierId, 'gpt-y', 'openai');
    const { route: chosen } = editor().change.mock.lastCall![1];
    expect(chosen).toMatchObject({ authType: 'api_key', model: 'gpt-y' });
  });

  // Good test: a Guardrail step calls a connected service, never a model of its own. Even a
  // draft that still carries the detection model of an older version gets none.
  it('has no model for a Guardrail step: none is shown as current, and a choice changes nothing', async () => {
    const draft = definition();
    const nodes = draft.nodes.map((node) =>
      node.type === 'guard' ? { ...node, ai: { route, kinds: ['person'] } } : node,
    );
    editor().setDraft({ ...draft, nodes } as WorkflowDefinition);
    await mount();
    const picker = await openPicker('mask');
    expect(picker.tiers[0]).toMatchObject({ id: 'workflow-step:mask', override_route: null });
    picker.onSelect(picker.tierId, 'gpt-x', 'openai', 'api_key');
    expect(editor().change).not.toHaveBeenCalled();
    expect(parts.picker).toBeUndefined();
  });

  it('shows no current model once the step is gone from the draft', async () => {
    await mount();
    const picker = await openPicker('model');
    const draft = definition();
    editor().setDraft({ ...draft, nodes: draft.nodes.filter((node) => node.id !== 'model') });
    expect(picker.tiers[0].override_route).toBeNull();
    picker.onSelect(picker.tierId, 'gpt-x', 'openai', 'api_key');
    expect(editor().change).not.toHaveBeenCalled();
  });

  it('closes, leads to the providers of the key, and reads the models again after a refresh', async () => {
    await mount();
    const picker = await openPicker('model');
    expect(parts.inspector!.suspended).toBe(true);
    picker.onProviderRefreshed();
    await waitFor(() => expect(api.models).toHaveBeenCalledTimes(2));
    expect(api.providers).toHaveBeenCalledTimes(2);
    expect(api.custom).toHaveBeenCalledTimes(1);
    picker.onConnectProviders();
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/keys/my%20key/providers');
    picker.onClose();
    expect(parts.picker).toBeUndefined();
  });
});
