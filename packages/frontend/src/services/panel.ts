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
      go({ kind, id }, { panelDepth: Math.max(depth(), 1) + 1, panelSteps: oneMore() }),
    /** Shows the next step in place of this one: Back skips the step that is done. */
    replace: (kind: string, id = '') => go({ kind, id }, location.state ?? {}, true),
    canGoBack: () => depth() > 1,
    back: () => navigate(-1),
    /** Leaves no view behind it, so the browser's back button does not reopen the panel. */
    close: () => (steps() > 0 ? navigate(-steps()) : go(null, {}, true)),
  };
}

export type Panel = ReturnType<typeof usePanel>;
