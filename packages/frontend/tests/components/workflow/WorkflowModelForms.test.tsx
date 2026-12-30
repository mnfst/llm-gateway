import { createSignal } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createInferenceNode, type WorkflowInferenceNode } from 'manifest-shared';

vi.mock('@solidjs/router', () => ({
  A: (props: { href: string; children: unknown }) => <a href={props.href}>{props.children}</a>,
}));

import { WorkflowInferenceForm } from '../../../src/components/workflow/WorkflowModelForms';
import {
  available,
  catalogOf,
  customRoute,
  defaultRoute,
  modelRoute,
} from '../../services/workflow-route.fixtures';
import { fakeRoutes, type FakeRoutes } from './workflow-routes.fake';

const onChange = vi.fn();
const models = [available('gpt-x', 'openai', { display_name: 'GPT X' }), available('gpt-y')];
/** A key with its default route and two custom ones, the first with a model that cannot stream. */
const routesOf = () =>
  fakeRoutes(
    catalogOf(
      [
        defaultRoute({ fallbacks: [modelRoute('gpt-y'), modelRoute('old-one')] }),
        customRoute('tier-1', { name: 'Premium', primary: modelRoute('old-one') }),
        customRoute('tier-2', { name: 'Batch' }),
      ],
      models,
    ),
  );
interface Options {
  fake?: FakeRoutes;
  locked?: string[];
  checked?: boolean;
}
/** The settings of a Model step that takes its changes, as the editor does. */
function mount(start: WorkflowInferenceNode, options: Options = {}) {
  const fake = options.fake ?? routesOf();
  const [node, setNode] = createSignal(start);
  render(() => (
    <WorkflowInferenceForm
      agentName="my-key"
      node={node()}
      routes={fake.routes}
      lockedTiers={new Set(options.locked ?? [])}
      checked={options.checked ?? false}
      onChange={(patch) => {
        onChange(patch);
        setNode({ ...node(), ...patch });
      }}
    />
  ));
  return { fake, node, setNode };
}
const select = () => screen.getByLabelText('Route') as HTMLSelectElement;
const options = () => [...select().options].map((option) => option.textContent);
const pick = (value: string) => fireEvent.change(select(), { target: { value } });
const panel = (name: string) => screen.getByRole('region', { name: `Route: ${name}` });
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

beforeEach(() => vi.clearAllMocks());

describe('WorkflowInferenceForm: which route', () => {
  it('lists the routes of the key, the one of the step chosen, and a way to make another', () => {
    mount(createInferenceNode('m'));
    expect(options()).toEqual(['Default route', 'Premium', 'Batch', 'New route…']);
    expect(select().value).toBe('default');
    expect(panel('Default')).toBeDefined();
    expect(document.querySelector('.wf-field__hint')!.textContent).toContain(
      'Several steps can send requests to the same route.',
    );
  });

  it('sends the step to another route, and back to the default one', () => {
    mount(createInferenceNode('m'));
    pick('tier-1');
    expect(onChange).toHaveBeenLastCalledWith({ source: 'tier', tier: 'tier-1' });
    expect(select().value).toBe('tier-1');
    expect(panel('Premium')).toBeDefined();
    pick('default');
    expect(onChange).toHaveBeenLastCalledWith({ source: 'routing', tier: null });
    expect(panel('Default')).toBeDefined();
  });

  it('asks for a route on a step that has none, and shows nothing of a route', () => {
    mount({ ...createInferenceNode('m'), source: 'tier' });
    expect(options()[0]).toBe('Choose a route');
    expect(select().value).toBe('');
    expect(select().options[0]!.disabled).toBe(true);
    expect(screen.queryByRole('region')).toBeNull();
    // What the step adds to its answers does not depend on its route.
    expect(
      screen.getByRole('switch', { name: 'Keep the conversation on this model' }),
    ).toBeDefined();
  });

  it('says so when the route of the step was deleted', () => {
    mount(createInferenceNode('m', 'tier-9'));
    expect(options()).toContain('This route no longer exists');
    expect(select().value).toBe('tier-9');
    expect(screen.queryByRole('region')).toBeNull();
  });
});

describe('WorkflowInferenceForm: a new route', () => {
  it('creates a route and sends the step to it', async () => {
    const fake = routesOf();
    fake.calls.createRoute.mockResolvedValue({ id: 'tier-3' });
    mount(createInferenceNode('m'), { fake });
    pick('new');
    // Until the route exists the list keeps showing the one the step has.
    expect(select().value).toBe('default');
    await vi.waitFor(() =>
      expect(onChange).toHaveBeenCalledExactlyOnceWith({ source: 'tier', tier: 'tier-3' }),
    );
    expect(fake.calls.createRoute).toHaveBeenCalledTimes(1);
  });

  it('leaves the step where it was when the route could not be created', async () => {
    const { fake } = mount(createInferenceNode('m', 'tier-1'));
    pick('new');
    expect(select().value).toBe('tier-1');
    await vi.waitFor(() => expect(fake.calls.createRoute).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not give the route to another step the settings show by then', async () => {
    const fake = routesOf();
    let created: (route: { id: string }) => void = () => {};
    fake.calls.createRoute.mockReturnValue(new Promise((resolve) => (created = resolve)));
    const { setNode } = mount(createInferenceNode('m'), { fake });
    pick('new');
    setNode(createInferenceNode('other'));
    created({ id: 'tier-3' });
    await Promise.resolve();
    await Promise.resolve();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('takes no other choice while the route is being created', () => {
    const fake = routesOf();
    mount(createInferenceNode('m'), { fake });
    fake.setBusy('new');
    expect(select().disabled).toBe(true);
  });
});

describe('WorkflowInferenceForm: what a route holds', () => {
  it('opens the pickers of the route over the canvas', () => {
    const { fake } = mount(createInferenceNode('m'));
    fireEvent.click(button('Change model'));
    expect(fake.pickers.openModel).toHaveBeenCalledExactlyOnceWith('default');
    fireEvent.click(button('Add a fallback'));
    expect(fake.pickers.openFallback).toHaveBeenCalledExactlyOnceWith('default');
  });

  it('writes the fallbacks of the route at once', () => {
    const { fake } = mount(createInferenceNode('m'));
    fireEvent.click(button('Remove the fallback gpt-y'));
    expect(fake.calls.setFallbacks).toHaveBeenCalledExactlyOnceWith('default', [
      modelRoute('old-one'),
    ]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('offers a model that can stream in place of the one that keeps the route from streaming', () => {
    const { fake } = mount(createInferenceNode('m'));
    fireEvent.click(button('Change old-one'));
    expect(fake.pickers.openFallback).toHaveBeenCalledExactlyOnceWith('default', 1);
    pick('tier-1');
    fireEvent.click(button('Change old-one'));
    expect(fake.pickers.openModel).toHaveBeenCalledExactlyOnceWith('tier-1', true);
  });

  it('writes how the answers of the route leave', () => {
    const fake = fakeRoutes();
    mount(createInferenceNode('m'), { fake, checked: true });
    fireEvent.click(screen.getByRole('radio', { name: 'Always stream' }));
    expect(fake.calls.setResponseMode).toHaveBeenCalledExactlyOnceWith('default', 'stream');
    expect(panel('Default').textContent).toContain('sent in one piece once checked');
  });

  it('holds its changes while the route is being written', () => {
    const fake = routesOf();
    mount(createInferenceNode('m', 'tier-1'), { fake });
    fake.setBusy('tier-1');
    expect(button('Change model').disabled).toBe(true);
    expect((screen.getByLabelText('Route name') as HTMLInputElement).disabled).toBe(true);
    // A write on another route does not hold this one.
    fake.setBusy('default');
    expect(button('Change model').disabled).toBe(false);
  });

  it('says when its changes apply, and reads the models of the providers again', () => {
    const fake = routesOf();
    mount(createInferenceNode('m'), { fake });
    expect(panel('Default').querySelector('.wf-route__hint')!.textContent).toBe(
      'Changes to a route apply at once. Steps and branches apply when you save.',
    );
    fireEvent.click(button('Refresh models'));
    expect(fake.calls.refreshModels).toHaveBeenCalledTimes(1);
    fake.setRefreshing(true);
    expect(button('Refreshing models…').disabled).toBe(true);
  });
});

describe('WorkflowInferenceForm: a custom route', () => {
  const name = () => screen.getByLabelText('Route name') as HTMLInputElement;

  it('has a name and a colour, which the default route has not', () => {
    const { fake } = mount(createInferenceNode('m'));
    expect(screen.queryByLabelText('Route name')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete route' })).toBeNull();
    pick('tier-2');
    fireEvent.input(name(), { target: { value: 'Nightly' } });
    fireEvent.blur(name());
    expect(fake.calls.updateRoute).toHaveBeenLastCalledWith('tier-2', { name: 'Nightly' });
    fireEvent.click(screen.getByRole('radio', { name: 'rose' }));
    expect(fake.calls.updateRoute).toHaveBeenLastCalledWith('tier-2', { badge_color: 'rose' });
  });

  /** Asks to delete the route, and says yes. */
  const confirmDelete = () => {
    fireEvent.click(button('Delete route'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete route' }).at(-1)!);
  };

  it('is deleted once confirmed, and its step goes back to the default route', async () => {
    const { fake } = mount(createInferenceNode('m', 'tier-2'));
    confirmDelete();
    await vi.waitFor(() =>
      expect(onChange).toHaveBeenCalledExactlyOnceWith({ source: 'routing', tier: null }),
    );
    expect(fake.calls.deleteRoute).toHaveBeenCalledExactlyOnceWith('tier-2');
  });

  it('keeps its step when it could not be deleted', async () => {
    const fake = routesOf();
    fake.calls.deleteRoute.mockResolvedValue(false);
    mount(createInferenceNode('m', 'tier-2'), { fake });
    confirmDelete();
    await vi.waitFor(() => expect(fake.calls.deleteRoute).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not move another step the settings show by then', async () => {
    const fake = routesOf();
    let deleted: (gone: boolean) => void = () => {};
    fake.calls.deleteRoute.mockReturnValue(new Promise((resolve) => (deleted = resolve)));
    const { setNode } = mount(createInferenceNode('m', 'tier-2'), { fake });
    confirmDelete();
    setNode(createInferenceNode('other', 'tier-2'));
    deleted(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('cannot be deleted while another step, or a saved one, sends requests to it', () => {
    mount(createInferenceNode('m', 'tier-2'), { locked: ['tier-2'] });
    expect(button('Delete route').disabled).toBe(true);
  });
});

describe('WorkflowInferenceForm: a key that still uses the routing being retired', () => {
  it('says so on a step of the default route, with the way to its former settings', () => {
    const fake = routesOf();
    fake.setLegacy(true);
    mount(createInferenceNode('m'), { fake });
    const notice = screen.getByRole('note');
    expect(notice.textContent).toContain(
      'This key still uses complexity or task-specific routing.',
    );
    const link = screen.getByRole('link', { name: 'Open the former Routing page' });
    expect(link.getAttribute('href')).toBe('/keys/my-key/routing/legacy');
    // A custom route is not reached through them.
    pick('tier-1');
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('says nothing to a key that never used it', () => {
    mount(createInferenceNode('m'));
    expect(screen.queryByRole('note')).toBeNull();
  });
});
