import { useLocation, useNavigate } from '@solidjs/router';

export interface PanelView {
  /** What the panel shows: `model`, `key`, `replace`… */
  kind: string;
  id: string;
}

const PARAM = 'panel';

export function readPanel(search: string): PanelView | null {
  const value = new URLSearchParams(search).get(PARAM);
  if (!value) return null;
  const cut = value.indexOf(':');
  return cut < 0
    ? { kind: value, id: '' }
    : { kind: value.slice(0, cut), id: value.slice(cut + 1) };
}

/** The address of a page with its panel open on something, or closed. */
export function panelHref(pathname: string, search: string, view: PanelView | null): string {
  const params = new URLSearchParams(search);
  params.delete(PARAM);
  if (view) params.set(PARAM, view.id ? `${view.kind}:${view.id}` : view.kind);
  // `:`, `/` and `~` are fine in a query, and an address people share stays readable.
  const query = params
    .toString()
    .replaceAll('%3A', ':')
    .replaceAll('%2F', '/')
    .replaceAll('%7E', '~');
  return query ? `${pathname}?${query}` : pathname;
}

/** Which way the panel moves: further in, or back to the view before. */
export type PanelDirection = 'forward' | 'back';
type LeaveHook = (direction: PanelDirection) => Promise<unknown> | undefined;

const leaveHooks = new Set<LeaveHook>();
let entering: { direction: PanelDirection; at: number } | null = null;
/** How long a move waits for the panel to show its next view. */
const ENTER_WINDOW_MS = 1000;

/** An open panel says how its content leaves before the panel shows another view. */
export function onPanelLeave(hook: LeaveHook): () => void {
  leaveHooks.add(hook);
  return () => leaveHooks.delete(hook);
}

/** The way the view that just arrived came in, read once. Null when nothing asked for a move. */
export function takePanelDirection(): PanelDirection | null {
  const move = entering;
  entering = null;
  return move && Date.now() - move.at < ENTER_WINDOW_MS ? move.direction : null;
}

/** Lets the content of the open panel leave, then shows the next view. */
function move(direction: PanelDirection, then: () => void): void {
  const leaving = [...leaveHooks].flatMap((hook) => hook(direction) ?? []);
  const arrive = () => {
    entering = { direction, at: Date.now() };
    then();
  };
  if (leaving.length === 0) arrive();
  else void Promise.allSettled(leaving).then(arrive);
}

interface PanelState {
  /** How many views deep the panel is. */
  panelDepth?: number;
  /** Entries the panel added to the history since it was closed; 0 when a link opened it. */
  panelSteps?: number;
}

/**
 * What the right panel of a page shows, kept in the address: a view can be
 * shared, and the browser's back button goes back through the views, then
 * closes the panel.
 */
export function usePanel() {
  const location = useLocation<PanelState>();
  const navigate = useNavigate();
  const view = () => readPanel(location.search);
  const depth = () => location.state?.panelDepth ?? 0;
  const steps = () => location.state?.panelSteps ?? 0;
  const go = (to: PanelView | null, state: PanelState, replace = false) =>
    navigate(panelHref(location.pathname, location.search, to), {
      state,
      scroll: false,
      resolve: false,
      replace,
    });
  /** Steps after one more entry; unknown stays unknown. */
  const oneMore = () => (view() === null ? 1 : steps() && steps() + 1);

  return {
    view,
    /** Opens the panel, or shows something else in it when it is open. */
    show: (kind: string, id = '') => {
      const replace = view() !== null && depth() <= 1;
      go({ kind, id }, { panelDepth: 1, panelSteps: replace ? steps() : oneMore() }, replace);
    },
    /** Goes further in the panel: Back returns to what it shows now. */
    push: (kind: string, id = '') =>
      move('forward', () =>
        go({ kind, id }, { panelDepth: Math.max(depth(), 1) + 1, panelSteps: oneMore() }),
      ),
    /** Shows the next step in place of this one: Back skips the step that is done. */
    replace: (kind: string, id = '') => go({ kind, id }, location.state ?? {}, true),
    canGoBack: () => depth() > 1,
    back: () => move('back', () => navigate(-1)),
    /** Leaves no view behind it, so the browser's back button does not reopen the panel. */
    close: () => (steps() > 0 ? navigate(-steps()) : go(null, {}, true)),
  };
}

export type Panel = ReturnType<typeof usePanel>;
