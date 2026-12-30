import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createInferenceNode, type WorkflowInferenceNode } from 'manifest-shared';
import WorkflowNodeCard from '../../../src/components/workflow/WorkflowNodeCard';
import { resetModelDeprecationsStore } from '../../../src/services/model-deprecations-store';
import type { LayoutItem } from '../../../src/services/workflow-layout';
import { nodeHeight } from '../../../src/services/workflow-metrics';
import type { RouteCatalog } from '../../../src/services/workflow-route-view';
import { deprecation } from '../../services/model-deprecation-fixtures';
import {
  catalogOf,
  customRoute,
  defaultRoute,
  modelRoute,
  twoRoutes,
} from '../../services/workflow-route.fixtures';

const onSelect = vi.fn();
/** The canvas behind the card: a press on it clears the selection. */
const onCanvas = vi.fn();
const onChangeModel = vi.fn();
interface Options {
  selected?: boolean;
  issues?: number;
  catalog?: RouteCatalog;
  checked?: boolean;
  busyRoute?: string | null;
  /** False for a canvas that cannot change a model: the one of a review. */
  canChange?: boolean;
}
function mount(node: WorkflowInferenceNode, options: Options = {}) {
  const item: LayoutItem = {
    id: node.id,
    kind: 'node',
    x: 10,
    y: 20,
    width: 252,
    height: nodeHeight(node),
  };
  render(() => (
    <div onClick={onCanvas}>
      <WorkflowNodeCard
        node={node}
        item={item}
        selected={options.selected ?? false}
        issues={options.issues ?? 0}
        traced={false}
        catalog={options.catalog ?? twoRoutes()}
        checked={options.checked}
        busyRoute={options.busyRoute}
        onSelect={onSelect}
        onChangeModel={options.canChange === false ? undefined : onChangeModel}
      />
    </div>
  ));
  return document.querySelector<HTMLElement>('.wf-node')!;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetModelDeprecationsStore();
});

describe('WorkflowNodeCard: a Model step', () => {
  const action = () => screen.getByRole('button', { name: /^(Change model|Choose a model)$/ });
  const note = (card: HTMLElement) => card.querySelector('.wf-node__note-text')!.textContent;

  it('shows its route, the model that answers and its fallbacks', () => {
    const fallbacks = [modelRoute('gpt-y'), modelRoute('gpt-z')];
    const card = mount(createInferenceNode('m'), {
      selected: true,
      catalog: catalogOf([defaultRoute({ fallbacks })]),
    });
    expect(card.getAttribute('aria-label')).toBe('Model step: Default, GPT X, +2 fallbacks');
    expect(card.getAttribute('aria-pressed')).toBe('true');
    expect(card.className).toContain('wf-node--slotted');
    expect(card.className).not.toContain('wf-node--private');
    expect(card.querySelector('.wf-node__title-text')!.textContent).toBe('Default');
    expect(card.querySelector('.wf-route-dot')).toBeNull();
    expect(card.querySelector('.wf-node__summary')!.textContent).toBe('GPT X');
    expect(card.querySelector('.wf-node__tile')!.children.length).toBeGreaterThan(0);
    expect(note(card)).toBe('+2 fallbacks');
    expect(card.querySelector('.wf-node__stream')).toBeNull();
    // The card and its button share one box: the step is placed by it.
    const box = card.parentElement!;
    expect(box.className).toBe('wf-model');
    expect(box.style.height).toBe('84px');
    expect(box.style.left).toBe('10px');
    expect(card.getAttribute('style')).toBeNull();
  });

  it('opens the model picker of its route from a button next to it', () => {
    mount(createInferenceNode('m'));
    const button = action();
    expect(button.getAttribute('aria-label')).toBe('Change model');
    expect(button.getAttribute('title')).toBe('Change model');
    expect(button.className).toBe('wf-model-action');
    expect(button.querySelector('svg')).not.toBeNull();
    fireEvent.click(button);
    expect(onChangeModel).toHaveBeenCalledExactlyOnceWith('default');
    expect(onSelect).not.toHaveBeenCalled();
    expect(onCanvas).not.toHaveBeenCalled();
  });

  it('asks for a model on a route that has none, in the colour of the route', () => {
    const card = mount(createInferenceNode('m', 'tier-1'));
    expect(card.getAttribute('aria-label')).toBe(
      'Model step: Premium, No model yet, Uses the default route until then',
    );
    expect(card.querySelector('.wf-route-dot')!.className).toContain(
      'header-tier-modal__swatch--indigo',
    );
    // The line is left to the button drawn over it.
    const summary = card.querySelector('.wf-node__summary')!;
    expect(summary.className).toContain('wf-node__summary--cta');
    expect(summary.getAttribute('aria-hidden')).toBe('true');
    expect(card.querySelector('.wf-node__tile svg')).not.toBeNull();
    const button = action();
    expect(button.textContent).toBe('Choose a model');
    expect(button.getAttribute('title')).toBeNull();
    expect(button.className).toContain('wf-model-action--cta');
    fireEvent.click(button);
    expect(onChangeModel).toHaveBeenCalledExactlyOnceWith('tier-1');
  });

  it('says what happens while the default route has no model', () => {
    const card = mount(createInferenceNode('m'), {
      catalog: catalogOf([defaultRoute({ primary: null })]),
    });
    expect(note(card)).toBe('Requests that name a model still work');
  });

  it('says so when its route was deleted, and offers no model to change', () => {
    const card = mount(createInferenceNode('m', 'gone'), { issues: 1 });
    expect(card.getAttribute('aria-label')).toBe(
      'Model step: Model, This route no longer exists, needs attention',
    );
    expect(card.querySelector('.wf-node__summary')!.className).not.toContain('--cta');
    expect(note(card)).toBe('');
    expect(screen.queryByRole('button', { name: /model$/ })).toBeNull();
  });

  it('marks a route that always streams, unless a step reads the answer first', () => {
    const catalog = catalogOf([defaultRoute({ responseMode: 'stream' })]);
    const streamed = mount(createInferenceNode('m'), { catalog });
    expect(streamed.querySelector('.wf-node__stream')!.textContent).toBe('Stream');
    expect(note(streamed)).toBe('No fallback');
  });

  it('says the answer is sent in one piece once a step checks it', () => {
    const catalog = catalogOf([defaultRoute({ responseMode: 'stream' })]);
    const card = mount(createInferenceNode('m'), { catalog, checked: true });
    expect(card.querySelector('.wf-node__stream')).toBeNull();
    expect(note(card)).toBe('No fallback · sent in one piece once checked');
    expect(card.getAttribute('aria-label')).toBe(
      'Model step: Default, GPT X, No fallback · sent in one piece once checked',
    );
  });

  it('tags a model its provider is retiring, without a link inside the step', () => {
    resetModelDeprecationsStore({ items: [deprecation()], routed: [] });
    const catalog = catalogOf([defaultRoute({ primary: modelRoute('gpt-4o-mini-tts') })]);
    const card = mount(createInferenceNode('m'), { catalog });
    const tag = card.querySelector('.model-deprecation-tag')!;
    expect(tag.tagName).toBe('SPAN');
    expect(card.querySelector('a')).toBeNull();
  });

  it('keeps the model button off while its route is being written', () => {
    mount(createInferenceNode('m'), { busyRoute: 'default' });
    expect((action() as HTMLButtonElement).disabled).toBe(true);
  });

  it('is in the private color when it answers private requests', () => {
    const card = mount({ ...createInferenceNode('m'), metadata: { private: 'true' } });
    expect(card.className).toContain('wf-node--private');
  });

  it('has no model button on a canvas that only shows a run', () => {
    const card = mount(createInferenceNode('m', 'tier-2'), {
      catalog: catalogOf([defaultRoute(), customRoute('tier-2', { primary: modelRoute('gpt-y') })]),
      canChange: false,
    });
    expect(card.querySelector('.wf-node__title-text')!.textContent).toBe('Route tier-2');
    expect(card.querySelector('.wf-node__summary')!.textContent).toBe('gpt-y');
    expect(document.querySelector('.wf-model-action')).toBeNull();
  });
});
