import { createRoot, createSignal } from 'solid-js';

/**
 * Dashboard layout style, separate from the light/dark colour theme.
 * `classic` is the original UI; `focus` is the simplified redesign.
 */
export type UiStyle = 'classic' | 'focus';

export const UI_STYLE_KEY = 'tiergates_ui_style';

// shortcut: Focus is hidden for now, so a stored 'focus' choice is ignored too
// (there is no switch to leave it). Read UI_STYLE_KEY again when the picker returns.
export function loadUiStyle(): UiStyle {
  return 'classic';
}

// One app-wide signal, so a switch in Settings reaches every mounted page.
const store = createRoot(() => {
  const [uiStyle, setUiStyleRaw] = createSignal<UiStyle>(loadUiStyle());
  return { uiStyle, setUiStyleRaw };
});

export const uiStyle = store.uiStyle;

export function setUiStyle(style: UiStyle): void {
  store.setUiStyleRaw(style);
  try {
    if (style === 'classic') localStorage.removeItem(UI_STYLE_KEY);
    else localStorage.setItem(UI_STYLE_KEY, style);
  } catch {
    /* ignore */
  }
}
