import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, createSignal } from 'solid-js';
import {
  coveredWidth,
  keepInView,
  openRequestedBranch,
} from '../../../src/components/workflow/canvas-follow';
import type { CanvasView } from '../../../src/components/workflow/canvas-view';
import type { PortRef } from '../../../src/services/workflow-graph';
import type { LayoutItem, WorkflowLayout } from '../../../src/services/workflow-layout';

const item = (id: string, over: Partial<LayoutItem> = {}): LayoutItem => ({
  id,
  kind: 'node',
  x: 100,
  y: 40,
  width: 200,
  height: 80,
  ...over,
});
const layoutOf = (width = 800, items: LayoutItem[] = [item('a')]): WorkflowLayout => ({
  items,
  edges: [],
  zones: [],
  width,
  height: 300,
});
const view = { fit: vi.fn(), reveal: vi.fn() } as unknown as CanvasView & {
  fit: ReturnType<typeof vi.fn>;
  reveal: ReturnType<typeof vi.fn>;
};
const onResize = vi.fn();
let dispose = () => {};

/** The canvas props as signals, and what follows them. */
function follow(onPage = true) {
  const element = onPage ? document.createElement('div') : undefined;
  const [layout, setLayout] = createSignal(layoutOf());
  const [selectedId, select] = createSignal<string | null>(null);
  const [panelWidth, setPanelWidth] = createSignal(0);
  const [insetBottom, setInsetBottom] = createSignal(64);
  const [openBranch, setOpenBranch] = createSignal<PortRef | null>(null);
  const openMenu = vi.fn();
  const props = {
    get layout() {
      return layout();
    },
    get selectedId() {
      return selectedId();
    },
    get panelWidth() {
      return panelWidth();
    },
    get insetBottom() {
      return insetBottom();
    },
    get openBranch() {
      return openBranch();
    },
  };
  createRoot((stop) => {
    dispose = stop;
    keepInView(props, view, () => element, onResize);
    openRequestedBranch(props, view, openMenu);
  });
  return { setLayout, select, setPanelWidth, setInsetBottom, setOpenBranch, openMenu };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  dispose();
  vi.unstubAllGlobals();
});

describe('coveredWidth', () => {
  const viewport = (right: number, width: number) =>
    ({ clientWidth: width, getBoundingClientRect: () => ({ right }) }) as unknown as HTMLElement;

  it('is nothing while the panel is closed or the canvas is not on the page', () => {
    expect(coveredWidth(0, viewport(1000, 800))).toBe(0);
    expect(coveredWidth(420, undefined)).toBe(0);
  });

  it('counts only what the panel covers of the canvas, not the margin beside it', () => {
    vi.stubGlobal('innerWidth', 1024);
    expect(coveredWidth(420, viewport(1000, 800))).toBe(396);
    expect(coveredWidth(420, viewport(1024, 800))).toBe(420);
    // A canvas that ends before the panel starts is not covered at all.
    expect(coveredWidth(420, viewport(500, 400))).toBe(0);
    // A canvas wider than the window cannot be covered beyond its own width.
    expect(coveredWidth(420, viewport(1400, 300))).toBe(300);
  });
});

describe('keepInView', () => {
  it('fits the flow when the canvas opens', () => {
    follow();
    expect(view.fit).toHaveBeenCalledTimes(1);
    expect(onResize).not.toHaveBeenCalled();
  });

  it('fits it again when the canvas changes size, and has the covered part measured again', () => {
    const observed: Array<() => void> = [];
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observed.push(callback);
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    follow();
    observed[0]!();
    expect(onResize).toHaveBeenCalledTimes(1);
    expect(view.fit).toHaveBeenCalledTimes(2);
    dispose();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('watches nothing before the canvas is on the page', () => {
    const observe = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = observe;
        disconnect() {}
      },
    );
    follow(false);
    expect(observe).not.toHaveBeenCalled();
  });

  it('fits the flow again when its shape changes, and keeps the selected step in view', () => {
    const { setLayout, select, setInsetBottom } = follow();
    select('a');
    view.fit.mockClear();
    view.reveal.mockClear();
    setLayout(layoutOf(1200));
    expect(view.fit).toHaveBeenCalledTimes(1);
    expect(view.reveal).toHaveBeenCalledExactlyOnceWith(item('a'));
    setInsetBottom(200);
    expect(view.fit).toHaveBeenCalledTimes(2);
  });

  // Good test: renaming a step must not move a canvas the user has moved.
  it('leaves the canvas alone for a change that keeps the shape of the flow', () => {
    const { setLayout } = follow();
    view.fit.mockClear();
    setLayout(layoutOf(800, [item('a', { x: 101 })]));
    expect(view.fit).not.toHaveBeenCalled();
  });

  it('brings the selected step out when it is selected, and when the panel changes width', () => {
    const { select, setPanelWidth } = follow();
    select('a');
    expect(view.reveal).toHaveBeenCalledTimes(1);
    setPanelWidth(420);
    expect(view.reveal).toHaveBeenCalledTimes(2);
    select('gone');
    select(null);
    expect(view.reveal).toHaveBeenCalledTimes(2);
  });
});

describe('openRequestedBranch', () => {
  const branch = item('add:gate:true', {
    kind: 'add',
    parent: { nodeId: 'gate', port: 'true' },
  });

  it('opens the menu of the open branch it is asked for, under its "Add step"', () => {
    const { setLayout, setOpenBranch, openMenu } = follow();
    setLayout(layoutOf(800, [item('gate'), branch]));
    const at = { nodeId: 'gate', port: 'true' };
    setOpenBranch(at);
    expect(view.reveal).toHaveBeenCalledWith(branch);
    expect(openMenu).toHaveBeenCalledExactlyOnceWith(at, 100, 128);
    // Asked again for the same branch: the menu opens again.
    setOpenBranch({ ...at });
    expect(openMenu).toHaveBeenCalledTimes(2);
  });

  it('opens nothing for a branch that is not open on the canvas, or for no branch', () => {
    const { setLayout, setOpenBranch, openMenu } = follow();
    setLayout(layoutOf(800, [item('gate'), branch]));
    setOpenBranch({ nodeId: 'gate', port: 'false' });
    setOpenBranch({ nodeId: 'other', port: 'true' });
    setOpenBranch(null);
    expect(openMenu).not.toHaveBeenCalled();
  });
});
