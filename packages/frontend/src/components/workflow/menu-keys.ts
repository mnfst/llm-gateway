import { onCleanup, onMount } from 'solid-js';

const ITEMS = '[role="menuitem"]:not([disabled])';

/** Arrow keys, Home and End move between the choices of the menu the key was pressed in. */
export function menuKeyDown(event: KeyboardEvent): void {
  const menu = event.currentTarget as HTMLElement;
  const items = [...menu.querySelectorAll<HTMLElement>(ITEMS)];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const last = items.length - 1;
  const moves: Record<string, number> = {
    ArrowDown: at >= last ? 0 : at + 1,
    ArrowUp: at <= 0 ? last : at - 1,
    Home: 0,
    End: last,
  };
  const next = items[moves[event.key] ?? -1];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

/**
 * What every menu of the canvas does: its first choice takes the focus, a
 * click outside `root` or Escape closes it, and the focus goes back to what
 * opened it. Escape closes the menu only: a drawer open behind it stays.
 */
export function useMenu(root: () => HTMLElement | undefined, onClose: () => void): void {
  let opener: Element | null = null;
  const onPointerDown = (event: PointerEvent) => {
    const element = root();
    if (element && !element.contains(event.target as Node)) onClose();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    onClose();
  };
  onMount(() => {
    opener = document.activeElement;
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    root()?.querySelector<HTMLElement>(ITEMS)?.focus();
  });
  onCleanup(() => {
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    if (opener instanceof HTMLElement && document.contains(opener)) opener.focus();
  });
}
