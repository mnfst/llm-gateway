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
  // `:` and `/` are fine in a query, and an address people share stays readable.
  const query = params.toString().replaceAll('%3A', ':').replaceAll('%2F', '/');
  return query ? `${pathname}?${query}` : pathname;
}

/**
 * What the right panel of a page shows, kept in the address: a view can be
 * shared, and the browser's back button goes back through the views, then
 * closes the panel.
 */
export function usePanel() {
  const location = useLocation<{ panelDepth?: number }>();
  const navigate = useNavigate();
  const view = () => readPanel(location.search);
  const depth = () => location.state?.panelDepth ?? 0;
  const go = (to: PanelView | null, panelDepth: number, replace = false) =>
    navigate(panelHref(location.pathname, location.search, to), {
      state: { panelDepth },
      scroll: false,
      resolve: false,
      replace,
    });

  return {
    view,
    /** Opens the panel, or shows something else in it when it is open. */
    show: (kind: string, id = '') => go({ kind, id }, 1, view() !== null && depth() <= 1),
    /** Goes further in the panel: Back returns to what it shows now. */
    push: (kind: string, id = '') => go({ kind, id }, Math.max(depth(), 1) + 1),
    canGoBack: () => depth() > 1,
    back: () => navigate(-1),
    close: () => go(null, 0),
  };
}

export type Panel = ReturnType<typeof usePanel>;
