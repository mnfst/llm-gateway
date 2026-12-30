import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@solidjs/testing-library';
import { openKey, page, parts, reset } from './workflow-page.mocks';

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

const routing = () => page.routing;
const mount = () => render(() => <Workflow />);

beforeEach(() => {
  vi.clearAllMocks();
  reset();
});

describe('Routing page: the request of a run', () => {
  it('opens beside the page, and closes', async () => {
    mount();
    expect(parts.request).toBeUndefined();
    parts.runs!.onOpenRequest('req-1');
    await screen.findByTestId('request');
    expect(parts.request!.messageId).toBe('req-1');
    parts.request!.onClose();
    expect(parts.request).toBeUndefined();
  });

  it('keeps Escape away from the settings of a step while it, or a model picker, is open', () => {
    mount();
    expect(parts.workspace!.dialogOpen).toBe(false);
    parts.runs!.onOpenRequest('req-1');
    expect(parts.workspace!.dialogOpen).toBe(true);
    parts.request?.onClose();
    routing().setPickerOpen(true);
    expect(parts.workspace!.dialogOpen).toBe(true);
  });

  it('closes when another key is opened', async () => {
    mount();
    parts.runs!.onOpenRequest('req-1');
    await screen.findByTestId('request');
    openKey('other');
    expect(parts.request).toBeUndefined();
    expect(parts.runs!.requestsHref).toBe('/keys/other/requests');
  });
});

describe('Routing page: the model pickers', () => {
  const pickers = () => parts.pickers!;

  it('are those of the routing, open for the route the canvas asks for', () => {
    mount();
    const { pickers: asked } = routing();
    expect(pickers().agentName()).toBe('my key');
    expect(pickers().dropdownTier).toBe(asked.modelSlot);
    expect(pickers().fallbackPickerTier).toBe(asked.fallbackSlot);
    expect(pickers().streamOnly).toBe(asked.streamOnly);
    expect(pickers().onDropdownClose).toBe(asked.closeModel);
    expect(pickers().onFallbackPickerClose).toBe(asked.closeFallback);
    expect(pickers().models()).toBe(routing().routes.catalog().models);
    expect(pickers().customProviders()).toBe(routing().routes.catalog().customProviders);
    expect(pickers().connectedProviders()).toEqual([]);
    // The page has no provider dialog and no setup instructions of its own.
    expect(pickers().showProviderModal()).toBe(false);
    expect(pickers().instructionModal()).toBeNull();
    expect(pickers().onProviderModalClose()).toBeUndefined();
    expect(pickers().onInstructionClose()).toBeUndefined();
  });

  it('show each route as a tier, the default one and the custom ones alike', () => {
    mount();
    expect(
      pickers()
        .tiers()
        .map((tier: { tier: string }) => tier.tier),
    ).toEqual(['default', 'tier-1']);
    expect(pickers().getTier('default').override_route).toMatchObject({ model: 'gpt-x' });
    expect(pickers().getTier('tier-1').override_route).toBeNull();
    expect(pickers().getTier('gone')).toBeUndefined();
  });

  it('write the model that is picked at once, as the model or as a fallback', () => {
    mount();
    pickers().onOverride('default', 'gpt-y', 'openai', 'api_key', 'Team');
    expect(routing().pickers.pickModel).toHaveBeenCalledExactlyOnceWith(
      'default',
      'gpt-y',
      'openai',
      'api_key',
      'Team',
    );
    pickers().onAddFallback('tier-1', 'gpt-z', 'openai');
    expect(routing().pickers.pickFallback).toHaveBeenCalledExactlyOnceWith(
      'tier-1',
      'gpt-z',
      'openai',
    );
  });

  it('read the routes again after a provider changed', async () => {
    mount();
    await pickers().onProviderUpdate();
    expect(routing().calls.refetch).toHaveBeenCalledTimes(1);
  });
});
