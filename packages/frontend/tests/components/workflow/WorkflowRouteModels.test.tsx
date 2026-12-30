import { createSignal } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import type { ModelRoute } from 'manifest-shared';
import { RouteFallbacks, RouteModel } from '../../../src/components/workflow/WorkflowRouteModels';
import { resetModelDeprecationsStore } from '../../../src/services/model-deprecations-store';
import { MAX_FALLBACKS, type KeyRoute } from '../../../src/services/workflow-route-view';
import { deprecation } from '../../services/model-deprecation-fixtures';
import {
  available,
  catalogOf,
  customRoute,
  defaultRoute,
  modelRoute,
} from '../../services/workflow-route.fixtures';

const onPickModel = vi.fn();
const onAddFallback = vi.fn();
const params = { get: vi.fn(() => null), set: vi.fn(() => Promise.resolve()) };
const models = [
  available('gpt-x', 'openai', { display_name: 'GPT X' }),
  available('gpt-y'),
  available('old-one', 'openai', { capabilities: [] }),
];
const three = () => [modelRoute('gpt-y'), modelRoute('old-one'), modelRoute('gpt-z')];

/** The models of a route that takes the changes made to its fallbacks, as the page does. */
function mount(start: KeyRoute, busy = false) {
  const [route, setRoute] = createSignal(start);
  const onFallbacks = vi.fn((next: ModelRoute[]) => {
    setRoute({ ...route(), fallbacks: next });
    return Promise.resolve();
  });
  const shared = () => ({
    agentName: 'my-key',
    route: route(),
    catalog: catalogOf([route()], models),
    params,
    busy,
    onPickModel,
    onAddFallback,
    onFallbacks,
  });
  render(() => (
    <>
      <RouteModel {...shared()} />
      <RouteFallbacks {...shared()} />
    </>
  ));
  return { onFallbacks, route };
}
const names = () =>
  [...document.querySelectorAll('.wf-fallback__name')].map((element) => element.textContent);
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

beforeEach(() => {
  vi.clearAllMocks();
  resetModelDeprecationsStore();
});

describe('RouteModel', () => {
  it('shows the model that answers, and changes it from a button named by what it does', () => {
    mount(defaultRoute());
    const change = button('Change model');
    expect(document.getElementById(change.getAttribute('aria-describedby')!)!.textContent).toBe(
      'GPT X',
    );
    fireEvent.click(change);
    expect(onPickModel).toHaveBeenCalledTimes(1);
    // Its saved parameters are kept with the route.
    expect(document.querySelector('.routing-card__chip-action')).not.toBeNull();
    expect(document.querySelector('.wf-route-model + .wf-field__hint')).toBeNull();
  });

  it('asks for a model, and says what the default route does without one', () => {
    mount(defaultRoute({ primary: null }));
    expect(button('Choose a model').className).toContain('wf-model-button--empty');
    expect(document.querySelector('.routing-card__chip-action')).toBeNull();
    expect(document.querySelector('.wf-field__hint')!.textContent).toBe(
      'Requests that name a model still work. auto requests get an error message.',
    );
  });

  it('says where a custom route sends its requests while it has no model', () => {
    mount(customRoute('tier-1'));
    expect(document.querySelector('.wf-field__hint')!.textContent).toBe(
      'Until it has a model, this route sends its requests to the default route.',
    );
  });

  it('cannot be changed while the route is being written', () => {
    mount(defaultRoute(), true);
    expect(button('Change model').disabled).toBe(true);
  });

  it('tags a model its provider is retiring, with the link to what replaces it', () => {
    resetModelDeprecationsStore({ items: [deprecation()], routed: [] });
    mount(defaultRoute({ primary: modelRoute('gpt-4o-mini-tts') }));
    expect(document.querySelector('a.model-deprecation-tag')).not.toBeNull();
  });
});

describe('RouteFallbacks', () => {
  it('says so when the route has none, and adds one', () => {
    mount(defaultRoute());
    expect(screen.queryByRole('list', { name: 'Fallbacks' })).toBeNull();
    expect(screen.getByText(/^No fallback\. Add one/)).toBeDefined();
    fireEvent.click(button('Add a fallback'));
    expect(onAddFallback).toHaveBeenCalledTimes(1);
  });

  it('has nothing to fall back from while the route has no model', () => {
    mount(defaultRoute({ primary: null }));
    expect(button('Add a fallback').disabled).toBe(true);
  });

  it('lists the fallbacks in the order they are tried, each with its key', () => {
    const labelled = modelRoute('gpt-y', 'openai', { keyLabel: 'Team key' });
    mount(defaultRoute({ fallbacks: [labelled, modelRoute('gpt-z')] }));
    expect(screen.getByRole('list', { name: 'Fallbacks' })).toBeDefined();
    expect(names()).toEqual(['gpt-y', 'gpt-z']);
    expect(document.querySelector('.wf-fallback__key')!.textContent).toBe('Key: Team key');
    expect(document.querySelectorAll('.wf-fallback__key')).toHaveLength(1);
    expect(screen.getByText('Tried in this order when the model fails.')).toBeDefined();
    expect(document.querySelectorAll('.wf-fallback .routing-card__chip-action')).toHaveLength(2);
    expect(document.querySelector('.routing-card__skipped-badge')).toBeNull();
  });

  it('marks the fallbacks a route that always streams passes over', () => {
    mount(defaultRoute({ fallbacks: three(), responseMode: 'stream' }));
    const skipped = [...document.querySelectorAll('.wf-fallback')].map(
      (row) => row.querySelector('.routing-card__skipped-badge') !== null,
    );
    // The second cannot stream; the third is not among the models the key knows.
    expect(skipped).toEqual([false, true, true]);
  });

  it('moves a fallback with the keyboard, and keeps the focus on it', async () => {
    const { onFallbacks } = mount(defaultRoute({ fallbacks: three() }));
    expect(button('Move the fallback gpt-y up').disabled).toBe(true);
    expect(button('Move the fallback gpt-z down').disabled).toBe(true);
    const down = button('Move the fallback gpt-y down');
    down.focus();
    fireEvent.click(down);
    await vi.waitFor(() => expect(names()).toEqual(['old-one', 'gpt-y', 'gpt-z']));
    expect(onFallbacks).toHaveBeenCalledExactlyOnceWith([
      modelRoute('old-one'),
      modelRoute('gpt-y'),
      modelRoute('gpt-z'),
    ]);
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(button('Move the fallback gpt-y down')),
    );
    fireEvent.click(button('Move the fallback gpt-y down'));
    // Last now: the focus goes to the way back up.
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(button('Move the fallback gpt-y up')),
    );
    fireEvent.click(button('Move the fallback gpt-y up'));
    await vi.waitFor(() => expect(names()).toEqual(['old-one', 'gpt-y', 'gpt-z']));
  });

  it('removes a fallback', () => {
    const { onFallbacks } = mount(defaultRoute({ fallbacks: three() }));
    fireEvent.click(button('Remove the fallback old-one'));
    expect(onFallbacks).toHaveBeenCalledExactlyOnceWith([modelRoute('gpt-y'), modelRoute('gpt-z')]);
    expect(names()).toEqual(['gpt-y', 'gpt-z']);
  });

  it('waits for the write under way before it takes another change', () => {
    const { onFallbacks } = mount(defaultRoute({ fallbacks: three() }), true);
    // The move buttons stay on, so that the focus is not lost: a move does nothing yet.
    fireEvent.click(button('Move the fallback gpt-y down'));
    expect(onFallbacks).not.toHaveBeenCalled();
    expect(button('Remove the fallback gpt-y').disabled).toBe(true);
    expect(button('Add a fallback').disabled).toBe(true);
  });

  it('stops at the most fallbacks a route can hold', () => {
    const fallbacks = Array.from({ length: MAX_FALLBACKS }, (_, i) => modelRoute(`gpt-${i}`));
    mount(defaultRoute({ fallbacks }));
    expect(screen.queryByRole('button', { name: 'Add a fallback' })).toBeNull();
    expect(screen.getByText(`A route has at most ${MAX_FALLBACKS} fallbacks.`)).toBeDefined();
  });
});
