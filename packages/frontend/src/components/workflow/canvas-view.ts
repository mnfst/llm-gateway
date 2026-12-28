import { createSignal, type Accessor, type Setter } from 'solid-js';

const ZOOM_MIN = 0.45;
const ZOOM_MAX = 1.5;
const FIT_MARGIN = 32;
const REVEAL_MARGIN = 28;

interface Size {
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

interface ViewOptions {
  viewport: () => HTMLElement | undefined;
  content: () => Size;
  /** Width covered on the right by the side panel. */
  insetRight: () => number;
  /** Height covered at the bottom by the test box or its button. */
  insetBottom: () => number;
  /** A click on the empty canvas (no drag). */
  onBackgroundClick: () => void;
}

/** How far to move a span so it sits inside `[margin, size - margin]`. */
function shift(start: number, end: number, size: number): number {
  if (end > size - REVEAL_MARGIN) return size - REVEAL_MARGIN - end;
  if (start < REVEAL_MARGIN) return REVEAL_MARGIN - start;
  return 0;
}

/** The canvas minus what floats at its bottom. */
function wholeArea(options: ViewOptions): Size {
  const el = options.viewport();
  return {
    width: Math.max(el?.clientWidth ?? 0, 240),
    height: Math.max((el?.clientHeight ?? 0) - options.insetBottom(), 200),
  };
}

/** What the side panel leaves uncovered. */
function visibleArea(options: ViewOptions): Size {
  const area = wholeArea(options);
  return { width: Math.max(area.width - options.insetRight(), 240), height: area.height };
}

/** Zoom and offset that show the whole content, centred. */
function fitted(area: Size, content: Size): { zoom: number; pan: Point } {
  const scale = Math.min(
    1,
    (area.width - FIT_MARGIN * 2) / content.width,
    (area.height - FIT_MARGIN * 2) / content.height,
  );
  const zoom = Math.max(ZOOM_MIN, scale);
  return {
    zoom,
    pan: {
      x: Math.max(FIT_MARGIN / 2, (area.width - content.width * zoom) / 2),
      y: Math.max(FIT_MARGIN / 2, (area.height - content.height * zoom) / 2),
    },
  };
}

/** Dragging the empty canvas moves the flow; a click without a drag deselects. */
function createDrag(
  options: ViewOptions,
  pan: Accessor<Point>,
  setPan: Setter<Point>,
  setDragging: Setter<boolean>,
) {
  let drag: { x: number; y: number; panX: number; panY: number; moved: boolean } | null = null;
  const onPointerDown = (event: PointerEvent) => {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || target.closest('button, .wf-menu, .wf-overlay')) return;
    drag = { x: event.clientX, y: event.clientY, panX: pan().x, panY: pan().y, moved: false };
    setDragging(true);
    options.viewport()?.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    setPan({ x: drag.panX + dx, y: drag.panY + dy });
  };
  const onPointerUp = () => {
    if (drag && !drag.moved) options.onBackgroundClick();
    drag = null;
    setDragging(false);
  };
  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp };
}

/** Pan, zoom and fit-to-view state of the canvas. */
export function createCanvasView(options: ViewOptions) {
  const [pan, setPan] = createSignal<Point>({ x: 0, y: 0 });
  const [zoom, setZoom] = createSignal(1);
  const [dragging, setDragging] = createSignal(false);

  const fit = () => {
    const next = fitted(wholeArea(options), options.content());
    setZoom(next.zoom);
    setPan(next.pan);
  };

  const zoomBy = (factor: number) => {
    const area = visibleArea(options);
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom() * factor));
    const ratio = next / zoom();
    const cx = area.width / 2;
    const cy = area.height / 2;
    setPan({ x: cx - (cx - pan().x) * ratio, y: cy - (cy - pan().y) * ratio });
    setZoom(next);
  };

  /** Pans just enough to bring a box of the flow out from under the side panel. */
  const reveal = (box: Point & Size) => {
    const area = visibleArea(options);
    const left = pan().x + box.x * zoom();
    const top = pan().y + box.y * zoom();
    const dx = shift(left, left + box.width * zoom(), area.width);
    const dy = shift(top, top + box.height * zoom(), area.height);
    if (dx !== 0 || dy !== 0) setPan({ x: pan().x + dx, y: pan().y + dy });
  };

  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? 1.1 : 1 / 1.1);
  };

  /** Canvas coordinates of a point of the flow. */
  const toScreen = (x: number, y: number): Point => ({
    x: pan().x + x * zoom(),
    y: pan().y + y * zoom(),
  });

  return {
    pan,
    zoom,
    dragging,
    fit,
    reveal,
    zoomBy,
    toScreen,
    handlers: { ...createDrag(options, pan, setPan, setDragging), onWheel },
  };
}
