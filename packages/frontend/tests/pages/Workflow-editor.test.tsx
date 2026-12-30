import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { definition, issue, page, parts, raisePing, reset, routesOf } from './workflow-page.mocks';

vi.mock('@solidjs/router', async () => (await import('./workflow-page.mocks')).routerMock());
vi.mock('../../src/services/sse.js', async () => (await import('./workflow-page.mocks')).sseMock());
vi.mock('../../src/services/workflow-editor.js', async () =>
  (await import('./workflow-page.mocks')).editorMock(),
);
vi.mock('../../src/services/workflow-routes.js', async () =>
  (await import('./workflow-page.mocks')).routesMock(),
);
vi.mock('../../src/components/workflow/WorkflowWorkspace.jsx', async () =>
  (await import('./workflow-page.mocks')).part('workspace'),
);
vi.mock('../../src/components/workflow/WorkflowToolbar.jsx', async () =>
  (await import('./workflow-page.mocks')).part('toolbar'),
);
vi.mock('../../src/components/workflow/WorkflowRuns.jsx', async () =>
  (await import('./workflow-page.mocks')).part('runs'),
);
vi.mock('../../src/components/workflow/WorkflowReviews.jsx', () => ({
  WorkflowReviews: (props: { agentName: string }) => (
    <div data-testid="reviews">{props.agentName}</div>
  ),
}));
vi.mock('../../src/components/workflow/WorkflowLeaveGuard.jsx', async () =>
  (await import('./workflow-page.mocks')).part('leave'),
);
vi.mock('../../src/components/RequestDrawer.jsx', async () =>
  (await import('./workflow-page.mocks')).part('request'),
);
vi.mock('../../src/components/RoutingModals.js', async () =>
  (await import('./workflow-page.mocks')).part('pickers'),
);
vi.mock('../../src/components/NoConnectionsPrompt.jsx', async () =>
  (await import('./workflow-page.mocks')).part('no-provider'),
);

import Workflow from '../../src/pages/Workflow';

const editor = () => page.editor;
const routing = () => page.routing;
const mount = () => render(() => <Workflow />);

beforeEach(() => {
  vi.clearAllMocks();
  reset();
});

describe('Routing page', () => {
  it('reads the steps and the routes of the key named in the address', () => {
    mount();
    expect(editor().agentName()).toBe('my key');
    expect(routesOf.agentName()).toBe('my key');
    // The editor knows the custom routes of the key: a step that names a deleted one is flagged.
    expect(editor().options!.tierIds!()).toEqual(['tier-1']);
  });

  it('gives the toolbar the state and the actions of the editor', () => {
    mount();
    expect(parts.toolbar).toMatchObject({
      dirty: true,
      saved: true,
      saving: false,
      loading: false,
      issues: [],
      warnings: [],
      onDiscard: editor().discard,
      onWarning: editor().select,
    });
    expect(parts.toolbar).not.toHaveProperty('enabled');
    editor().setBusy('save');
    expect(parts.toolbar!.saving).toBe(true);
    parts.toolbar!.onSave();
    expect(editor().save).toHaveBeenCalledTimes(1);
    parts.toolbar!.onReset();
    expect(editor().reset).toHaveBeenCalledTimes(1);
  });

  it('opens the settings of the step a thing to finish names', () => {
    mount();
    parts.toolbar!.onIssue(issue('mask', 'missing_guardrail'));
    expect(editor().selectedId()).toBe('mask');
    expect(parts.workspace!.openBranch).toBeNull();
    // A branch issue without its branch is finished from the step too.
    parts.toolbar!.onIssue(issue('model', 'dangling_output'));
    expect(editor().selectedId()).toBe('model');
  });

  it('opens the menu of an open branch instead, with no step selected', () => {
    mount();
    editor().select('mask');
    parts.toolbar!.onIssue({ ...issue('model', 'dangling_output'), port: 'out' });
    expect(editor().selectedId()).toBeNull();
    expect(parts.workspace!.openBranch).toEqual({ nodeId: 'model', port: 'out' });
  });

  it('gives the canvas the key, its editor, its routes and the names of a run', () => {
    mount();
    expect(parts.workspace).toMatchObject({
      agentName: 'my key',
      editor: editor(),
      routes: routing().routes,
      dialogOpen: false,
      openBranch: null,
    });
    expect(parts.workspace!.names.definition).toBe(editor().draft());
    expect(parts.workspace!.names.routes).toBe(routing().routes.routes());
  });

  it('lists the latest requests of the key, with the steps the canvas still has', () => {
    mount();
    expect(parts.runs).toMatchObject({
      runs: [{ id: 'run-1' }],
      loading: false,
      error: undefined,
      saved: true,
      selectedId: 'run-1',
      requestsHref: '/keys/my%20key/requests',
      onSelect: editor().showRun,
    });
    expect(parts.runs!.names).toBe(parts.workspace!.names);
    expect([...parts.runs!.stepIds]).toEqual(
      editor()
        .draft()!
        .nodes.map((node) => node.id),
    );
  });

  it('lists nothing of a key whose steps are not read yet', () => {
    editor().setDraft(null);
    editor().setSaved(undefined);
    editor().selectedRun = () => null;
    mount();
    expect(parts.toolbar!.saved).toBe(false);
    expect(parts.runs).toMatchObject({ saved: false, selectedId: null });
    expect([...parts.runs!.stepIds]).toEqual([]);
    expect(screen.queryByTestId('reviews')).toBeNull();
  });

  it('lists a new request of the key as soon as the gateway reports one', () => {
    mount();
    expect(editor().refetchRuns).not.toHaveBeenCalled();
    raisePing();
    expect(editor().refetchRuns).toHaveBeenCalledTimes(1);
    parts.runs!.onRefresh();
    expect(editor().refetchRuns).toHaveBeenCalledTimes(2);
  });

  it('asks before the page is left with changes that are not saved', () => {
    mount();
    expect(parts.leave!.dirty).toBe(true);
  });

  // Good test: the answers held for a person are decided here, so the inbox must be on the tab.
  it('lists the held answers of a key that saved its steps, and none before', () => {
    mount();
    expect(screen.getByTestId('reviews').textContent).toBe('my key');
    editor().setSaved({ saved: false, definition: definition() });
    expect(screen.queryByTestId('reviews')).toBeNull();
  });

  it('says above the canvas that the saved steps cannot run', () => {
    editor().setSaved({
      saved: true,
      problem: 'Its saved steps can no longer be read.',
      definition: definition(),
    });
    mount();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Its saved steps can no longer be read.');
    expect(alert.previousElementSibling).toBe(screen.getByTestId('toolbar'));
    expect(alert.nextElementSibling).toBe(screen.getByTestId('workspace'));
  });
});

describe('Routing page: what it shows in place of the canvas', () => {
  it('waits while the routes of the key are read', () => {
    routing().setReady(false);
    mount();
    expect(document.querySelector('.wf-canvas--loading')!.getAttribute('aria-busy')).toBe('true');
    expect(parts.toolbar).toBeUndefined();
    expect(parts.workspace).toBeUndefined();
    routing().setReady(true);
    expect(parts.workspace).toBeDefined();
    expect(document.querySelector('.wf-canvas--loading')).toBeNull();
  });

  it('leads to the providers when the key can reach none', () => {
    routing().setHasProvider(false);
    mount();
    expect(screen.getByTestId('no-provider')).toBeDefined();
    expect(parts.toolbar).toBeUndefined();
    expect(parts.runs).toBeUndefined();
  });

  it('offers to read the steps again when they could not be read, and only them', () => {
    editor().setError(new Error('The steps could not be loaded'));
    mount();
    expect(screen.getByRole('alert').textContent).toContain('The steps could not be loaded');
    expect(parts.toolbar).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(editor().refetch).toHaveBeenCalledTimes(1);
    expect(routing().calls.refetch).not.toHaveBeenCalled();
  });

  it('offers to read the routes again when they could not be read, and keeps the draft', () => {
    routing().setError(new Error('The routes could not be loaded'));
    mount();
    expect(screen.getByRole('alert').textContent).toContain('The routes could not be loaded');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(routing().calls.refetch).toHaveBeenCalledTimes(1);
    // Reading the steps again would replace what is on the canvas.
    expect(editor().refetch).not.toHaveBeenCalled();
  });
});

describe('Routing page: a key that still uses the routing being retired', () => {
  it('says so above the canvas, with the way to the former page', () => {
    routing().setLegacy(true);
    mount();
    const notice = screen.getByRole('note');
    expect(notice.textContent).toContain(
      'This key still uses complexity or task-specific routing.',
    );
    expect(notice.nextElementSibling).toBe(screen.getByTestId('workspace'));
    const link = screen.getByRole('link', { name: 'former Routing page' });
    expect(link.getAttribute('href')).toBe('/keys/my%20key/routing/legacy');
  });

  it('says nothing to a key that never used it', () => {
    mount();
    expect(screen.queryByRole('note')).toBeNull();
  });
});
