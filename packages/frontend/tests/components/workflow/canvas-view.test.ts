import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'solid-js';
import { createCanvasView } from '../../../src/components/workflow/canvas-view';

const onBackgroundClick = vi.fn();
const setPointerCapture = vi.fn();
interface Setup {
  width?: number;
  height?: number;
  content?: { width: number; height: number };
  insetRight?: number;
  insetBottom?: number;
  viewport?: boolean;
  capture?: boolean;
}
const open = (setup: Setup = {}) => {
  const element = {
    clientWidth: setup.width ?? 1000,
    clientHeight: setup.height ?? 600,
    ...(setup.capture === false ? {} : { setPointerCapture }),
  } as unknown as HTMLElement;
  return createRoot(() =>
    createCanvasView({
      viewport: () => (setup.viewport === false ? undefined : element),
      content: () => setup.content ?? { width: 400, height: 200 },
      insetRight: () => setup.insetRight ?? 0,
      insetBottom: () => setup.insetBottom ?? 0,
      onBackgroundClick,
    }),
  );
};
const pointer = (over: Partial<PointerEvent> & { on?: string } = {}) => {
  const target = document.createElement(over.on ?? 'div');
  return { button: 0, clientX: 0, clientY: 0, pointerId: 7, target, ...over } as PointerEvent;
};

beforeEach(() => vi.clearAllMocks());

describe('canvas view: fit', () => {
  it('centres a flow that fits, at its real size', () => {
    const view = open();
    view.fit();
    expect(view.zoom()).toBe(1);
    expect(view.pan()).toEqual({ x: 300, y: 200 });
  });

  it('leaves room for what floats at the bottom of the canvas', () => {
    const view = open({ insetBottom: 100 });
    view.fit();
    expect(view.pan()).toEqual({ x: 300, y: 150 });
  });

  it('shrinks a flow a little too wide to fit', () => {
    const view = open({ content: { width: 1000, height: 200 } });
    view.fit();
    expect(view.zoom()).toBeCloseTo(0.936);
    expect(view.pan().x).toBeCloseTo(32);
  });

  // Good test: a long flow stays readable. It shows its start, and the rest is reached by moving.
  it('never shrinks a long flow under a readable size: it shows its start', () => {
    const view = open({ content: { width: 4000, height: 2000 } });
    view.fit();
    expect(view.zoom()).toBe(0.9);
    expect(view.pan()).toEqual({ x: 16, y: 16 });
  });

  // Good test: the button shows the whole of a long flow, which opening the canvas never does.
  it('shows a whole long flow when asked to, down to the smallest zoom', () => {
    const view = open({ content: { width: 1000, height: 1000 } });
    view.fitAll();
    expect(view.zoom()).toBeCloseTo(0.536);
    const huge = open({ content: { width: 4000, height: 4000 } });
    huge.fitAll();
    expect(huge.zoom()).toBe(0.3);
    expect(huge.pan()).toEqual({ x: 16, y: 16 });
  });

  it('counts on a small canvas while it has no size yet', () => {
    const view = open({ viewport: false, content: { width: 100, height: 100 } });
    view.fit();
    expect(view.zoom()).toBe(1);
    expect(view.pan()).toEqual({ x: 70, y: 50 });
  });
});

describe('canvas view: zoom', () => {
  it('zooms around the middle of what the side panel leaves uncovered', () => {
    const view = open({ insetRight: 400 });
    view.zoomBy(1.2);
    expect(view.zoom()).toBeCloseTo(1.2);
    expect(view.pan().x).toBeCloseTo(-60);
    expect(view.pan().y).toBeCloseTo(-60);
  });

  it('stops at its smallest and its largest', () => {
    const view = open();
    view.zoomBy(10);
    expect(view.zoom()).toBe(1.5);
    view.zoomBy(0.01);
    expect(view.zoom()).toBe(0.3);
  });

  it('zooms with the wheel only while Ctrl or Cmd is held', () => {
    const view = open();
    const preventDefault = vi.fn();
    view.handlers.onWheel({ deltaY: -1, preventDefault } as unknown as WheelEvent);
    expect(view.zoom()).toBe(1);
    expect(preventDefault).not.toHaveBeenCalled();
    view.handlers.onWheel({ deltaY: -1, ctrlKey: true, preventDefault } as unknown as WheelEvent);
    expect(view.zoom()).toBeCloseTo(1.1);
    view.handlers.onWheel({ deltaY: 1, metaKey: true, preventDefault } as unknown as WheelEvent);
    expect(view.zoom()).toBeCloseTo(1);
    expect(preventDefault).toHaveBeenCalledTimes(2);
  });

  it('tells where a point of the flow is on the canvas', () => {
    const view = open();
    view.fit();
    view.zoomBy(1.5);
    const { x, y } = view.toScreen(100, 50);
    expect(x).toBeCloseTo(view.pan().x + 150);
    expect(y).toBeCloseTo(view.pan().y + 75);
  });
});

describe('canvas view: reveal', () => {
  const box = { x: 0, y: 0, width: 200, height: 80 };

  it('leaves the canvas alone for a step that is in view', () => {
    const view = open();
    view.fit();
    const before = view.pan();
    view.reveal(box);
    expect(view.pan()).toBe(before);
  });

  it('brings a step out from under the side panel', () => {
    const view = open({ insetRight: 600 });
    view.fit();
    view.reveal({ ...box, x: 300 });
    // 400 left uncovered: the step ends 28 before the panel.
    expect(view.pan().x + 500).toBe(372);
  });

  it('brings back a step that left by the top or the left', () => {
    const view = open();
    view.handlers.onPointerDown(pointer());
    view.handlers.onPointerMove(pointer({ clientX: -500, clientY: -300 }));
    view.handlers.onPointerUp();
    view.reveal(box);
    expect(view.pan()).toEqual({ x: 28, y: 28 });
  });

  it('brings up a step that sits under the bottom of the canvas', () => {
    const view = open({ insetBottom: 300 });
    view.reveal({ ...box, y: 400 });
    expect(view.pan()).toEqual({ x: 28, y: 300 - 28 - 480 });
  });
});

describe('canvas view: moving the canvas', () => {
  it('follows the pointer while the empty canvas is dragged', () => {
    const view = open();
    view.handlers.onPointerDown(pointer({ clientX: 10, clientY: 10 }));
    expect(view.dragging()).toBe(true);
    expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(7);
    view.handlers.onPointerMove(pointer({ clientX: 60, clientY: 30 }));
    expect(view.pan()).toEqual({ x: 50, y: 20 });
    view.handlers.onPointerUp();
    expect(view.dragging()).toBe(false);
    expect(onBackgroundClick).not.toHaveBeenCalled();
    // The pointer is free again.
    view.handlers.onPointerMove(pointer({ clientX: 500, clientY: 500 }));
    expect(view.pan()).toEqual({ x: 50, y: 20 });
  });

  it('takes a press that barely moves for a click on the empty canvas', () => {
    const view = open({ capture: false });
    view.handlers.onPointerDown(pointer());
    view.handlers.onPointerMove(pointer({ clientX: 1, clientY: 1 }));
    view.handlers.onPointerCancel();
    expect(onBackgroundClick).toHaveBeenCalledTimes(1);
  });

  it('starts no drag from a button, nor with another mouse button', () => {
    const view = open();
    view.handlers.onPointerDown(pointer({ on: 'button' }));
    view.handlers.onPointerDown(pointer({ button: 2 }));
    expect(view.dragging()).toBe(false);
    view.handlers.onPointerUp();
    expect(onBackgroundClick).not.toHaveBeenCalled();
  });

  it('starts no drag before the canvas is on the page', () => {
    const view = open({ viewport: false });
    view.handlers.onPointerDown(pointer());
    expect(view.dragging()).toBe(true);
    expect(setPointerCapture).not.toHaveBeenCalled();
  });
});
