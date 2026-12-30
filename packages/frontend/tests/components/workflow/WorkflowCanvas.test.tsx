import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import {
  createBlockNode,
  createConditionNode,
  createDecisionWorkflow,
  createInferenceNode,
  startNode,
  workflow,
  type WorkflowDefinition,
} from 'manifest-shared';
import WorkflowCanvas from '../../../src/components/workflow/WorkflowCanvas';
import { branchActionLabel } from '../../../src/services/workflow-display';
import type { PortRef } from '../../../src/services/workflow-graph';
import { layoutWorkflow } from '../../../src/services/workflow-layout';
import { twoRoutes } from '../../services/workflow-route.fixtures';

const actions = {
  onSelect: vi.fn(),
  onAdd: vi.fn(),
  onConnect: vi.fn(),
  onDisconnect: vi.fn(),
};

/** An If step whose branch is open, or goes to a Block step. */
const gated = (open = true): WorkflowDefinition =>
  workflow([
    startNode('gate'),
    { ...createConditionNode('gate'), outputs: { b1: open ? null : 'refuse', else: 'model' } },
    ...(open ? [] : [createBlockNode('refuse')]),
    createInferenceNode('model'),
  ]);
const TRUE: PortRef = { nodeId: 'gate', port: 'b1' };
const FALSE: PortRef = { nodeId: 'gate', port: 'else' };

interface Setup {
  definition?: WorkflowDefinition;
  panelWidth?: number;
  traced?: string[];
}
function mount(setup: Setup = {}) {
  const definition = setup.definition ?? gated();
  const [openBranch, setOpenBranch] = createSignal<PortRef | null>(null);
  const [panelWidth, setPanelWidth] = createSignal(setup.panelWidth ?? 0);
  const view = render(() => (
    <WorkflowCanvas
      definition={definition}
      layout={layoutWorkflow(definition)}
      selectedId={null}
      issues={[]}
      warnings={[]}
      connections={[]}
      highlight={{ nodes: new Set(), edges: new Set(setup.traced ?? []) }}
      steps={[]}
      catalog={twoRoutes()}
      panelWidth={panelWidth()}
      insetBottom={64}
      openBranch={openBranch()}
      {...actions}
    >
      <p>Floating</p>
    </WorkflowCanvas>
  ));
  return { ...view, definition, setOpenBranch, setPanelWidth };
}
const canvas = () => document.querySelector<HTMLElement>('.wf-canvas')!;
const stage = () => document.querySelector<HTMLElement>('.wf-stage')!;
const plus = (definition: WorkflowDefinition, at: PortRef, canAdd = true) =>
  screen.getByRole('button', { name: branchActionLabel(definition, at, canAdd) });
const item = (name: string | RegExp) => screen.getByRole('menuitem', { name });

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('WorkflowCanvas: the flow', () => {
  it('draws the steps, the response, the zones and what floats above them', () => {
    const { definition } = mount();
    const layout = layoutWorkflow(definition);
    expect(stage().style.width).toBe(`${layout.width}px`);
    expect(stage().style.height).toBe(`${layout.height}px`);
    expect(
      [...document.querySelectorAll('[data-node-id]')].map((el) => el.getAttribute('data-node-id')),
    ).toEqual(['request', 'gate', 'model']);
    expect(document.querySelector('.wf-end')!.textContent).toBe('Response');
    expect([...document.querySelectorAll('.wf-zone__label')].map((el) => el.textContent)).toEqual(
      layout.zones.map((zone) => zone.label),
    );
    expect(screen.getByText('Floating')).toBeDefined();
    expect(document.querySelectorAll('svg.wf-edges path.wf-edge')).toHaveLength(
      layout.edges.length,
    );
  });

  it('names each branch next to the step it leaves, for the eye only', () => {
    mount();
    const labels = [...document.querySelectorAll('.wf-edge-label')];
    expect(labels.map((el) => el.textContent)).toEqual(['New branch', 'Otherwise']);
    expect(labels.every((el) => el.getAttribute('aria-hidden') === 'true')).toBe(true);
    // A long name is cut on the canvas: the whole of it is in the tooltip.
    expect(labels[0]!.getAttribute('title')).toBe('New branch');
    expect(document.querySelector('.wf-edge-label--positive')).toBeNull();
  });

  it('draws the "yes" of a Decision step in the colour of a match', () => {
    mount({ definition: createDecisionWorkflow() });
    const positive = document.querySelectorAll('.wf-edge-label--positive');
    expect([...positive].map((el) => el.textContent)).toEqual(['yes']);
  });

  it('lights the branches a run went through', () => {
    const { definition } = mount({ traced: ['gate:else'] });
    const traced = layoutWorkflow(definition).edges.filter((edge) => edge.id === 'gate:else');
    expect(traced).toHaveLength(1);
    expect(document.querySelectorAll('path.wf-edge--traced')).toHaveLength(1);
    expect(document.querySelector('path.wf-edge--traced')!.getAttribute('marker-end')).toBe(
      'url(#wf-arrow-traced)',
    );
    expect(document.querySelectorAll('.wf-edge-label--traced')).toHaveLength(1);
  });

  it('selects the step that is clicked, and nothing on a click on the empty canvas', () => {
    mount();
    fireEvent.click(document.querySelector('[data-node-id="gate"]')!);
    expect(actions.onSelect).toHaveBeenCalledExactlyOnceWith('gate');
    fireEvent.pointerDown(canvas(), { button: 0 });
    expect(canvas().className).toContain('wf-canvas--dragging');
    fireEvent.pointerUp(canvas());
    expect(actions.onSelect).toHaveBeenLastCalledWith(null);
    expect(canvas().className).not.toContain('wf-canvas--dragging');
  });

  it('zooms from its buttons and fits the whole flow', () => {
    mount();
    const fitted = stage().style.transform;
    expect(fitted).toContain('scale(0.9)');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(stage().style.transform).toContain('scale(1.08)');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(stage().style.transform).toContain('scale(0.75');
    // The button shows the whole flow, smaller than the canvas opens it when it has to.
    fireEvent.click(screen.getByRole('button', { name: 'Fit to view' }));
    const scale = Number(/scale\(([\d.]+)\)/.exec(stage().style.transform)?.[1]);
    expect(scale).toBeLessThan(0.9);
    expect(scale).toBeGreaterThanOrEqual(0.3);
  });
});

describe('WorkflowCanvas: the menu of a branch', () => {
  it('opens from the "Add step" of an open branch, and adds the step that is picked there', () => {
    const { definition } = mount();
    expect(screen.queryByRole('menu')).toBeNull();
    const add = plus(definition, TRUE);
    expect(add.getAttribute('aria-haspopup')).toBe('menu');
    fireEvent.click(add);
    expect(screen.getByRole('menu')).toBeDefined();
    fireEvent.click(item(/^Block/));
    expect(actions.onAdd).toHaveBeenCalledExactlyOnceWith(TRUE, 'block');
    expect(screen.queryByRole('menu')).toBeNull();
    // Opening a menu is not a click on the canvas.
    expect(actions.onSelect).not.toHaveBeenCalled();
  });

  it('opens from the "+" of a connected branch, which can go to a step that is there', () => {
    const { definition } = mount({ definition: gated(false) });
    const insert = plus(definition, FALSE);
    expect(insert.className).toBe('wf-edge-add');
    expect(insert.title).toBe(branchActionLabel(definition, FALSE));
    fireEvent.click(insert);
    fireEvent.click(item(/^Guardrail/));
    expect(actions.onAdd).toHaveBeenCalledExactlyOnceWith(FALSE, 'guard');
    fireEvent.click(plus(definition, FALSE));
    // A Block step ends a path: none is added in the middle of a branch, the branch goes to one.
    fireEvent.click(item(/^Block/));
    expect(actions.onConnect).toHaveBeenCalledExactlyOnceWith(FALSE, 'refuse');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('disconnects the branch it was opened for', () => {
    const { definition } = mount({ definition: gated(false) });
    fireEvent.click(plus(definition, FALSE));
    fireEvent.click(item(/^Disconnect this branch/));
    expect(actions.onDisconnect).toHaveBeenCalledExactlyOnceWith(FALSE);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on Escape and changes nothing', () => {
    const { definition } = mount();
    fireEvent.click(plus(definition, TRUE));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(actions.onAdd).not.toHaveBeenCalled();
  });

  it('opens for the open branch the "To finish" bar points at', () => {
    const { setOpenBranch } = mount();
    setOpenBranch({ ...TRUE });
    expect(screen.getByRole('menu')).toBeDefined();
    fireEvent.click(item(/^Block/));
    expect(actions.onAdd).toHaveBeenCalledExactlyOnceWith(TRUE, 'block');
  });

  it('stays inside the canvas, whatever its size', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
    const { definition } = mount();
    fireEvent.click(plus(definition, TRUE));
    expect(document.querySelector<HTMLElement>('.wf-menu')!.style.left).toBe('8px');
  });
});

describe('WorkflowCanvas: under the side panel', () => {
  it('knows how much of it the panel covers, and measures again when sizes change', () => {
    const observed: Array<() => void> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observed.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('innerWidth', 1200);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ right: 1200 } as DOMRect);
    const { setPanelWidth } = mount();
    expect(canvas().style.getPropertyValue('--wf-inset-right')).toBe('0px');
    setPanelWidth(420);
    expect(canvas().style.getPropertyValue('--wf-inset-right')).toBe('420px');
    // The window got wider: the canvas now ends 100px before the panel.
    rect.mockReturnValue({ right: 1100 } as DOMRect);
    observed[0]!();
    expect(canvas().style.getPropertyValue('--wf-inset-right')).toBe('320px');
  });
});
