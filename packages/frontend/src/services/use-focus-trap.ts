import { createEffect, onCleanup, type Accessor } from 'solid-js';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * The radios of `el`'s group inside `root` (same name, same form), or null
 * when `el` is not a radio. A radio without a name is a group of its own.
 */
function radioGroup(root: HTMLElement, el: Element | null): HTMLInputElement[] | null {
  if (!(el instanceof HTMLInputElement) || el.type !== 'radio') return null;
  if (!el.name) return [el];
  return [
    ...root.querySelectorAll<HTMLInputElement>(
      `input[type="radio"][name="${CSS.escape(el.name)}"]`,
    ),
  ].filter((radio) => radio.form === el.form);
}

/**
 * The elements Tab can reach, in order. A radio group is one Tab stop: its
 * checked radio, or its first one when none is checked. Listing the others
 * would make the trap miss the real first or last stop and let Tab out.
 */
function tabbables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter((el) => {
    const group = radioGroup(root, el);
    if (!group) return true;
    const checked = group.find((radio) => radio.checked);
    return checked ? checked === el : group[0] === el;
  });
}

/** Whether `active` is the stop `stop`: the same element, or a radio of its group. */
function isStop(root: HTMLElement, active: Element | null, stop: HTMLElement): boolean {
  return active === stop || (radioGroup(root, stop)?.includes(active as HTMLInputElement) ?? false);
}

/**
 * Focus on open: the caller's initial element, then the first Tab stop, then
 * the container itself when it can take focus.
 */
function focusInitial(root: HTMLElement, initial: HTMLElement | undefined): void {
  const target = initial ?? tabbables(root)[0];
  if (target) target.focus();
  else if (root.tabIndex >= 0 || root.hasAttribute('tabindex')) root.focus();
}

/** Wraps Tab from the last stop to the first, and Shift+Tab the other way. */
function wrapTab(root: HTMLElement, event: KeyboardEvent): void {
  if (event.defaultPrevented || event.key !== 'Tab') return;
  const list = tabbables(root);
  if (list.length === 0) {
    event.preventDefault();
    return;
  }
  const first = list[0]!;
  const last = list[list.length - 1]!;
  const active = document.activeElement;
  if (event.shiftKey && isStop(root, active, first)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && isStop(root, active, last)) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * Focus goes back to the element that opened the dialog. When closing also
 * removes that element (a toolbar that disappears with the selection), focus
 * would fall to the page body: `fallback` then takes it, once the close is done.
 */
function restoreFocus(opener: HTMLElement | null, fallback?: () => HTMLElement | null): void {
  if (opener && document.contains(opener)) opener.focus();
  if (!fallback) return;
  queueMicrotask(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    const target = fallback();
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus();
  });
}

/**
 * Trap Tab focus inside `container` while `open()` is true and restore focus
 * to the previously-focused element on close.
 *
 * `aria-modal="true"` tells screen readers a dialog traps focus, but keyboard
 * users can still Tab their way out without this — so we wrap focus
 * imperatively at the first/last focusable element.
 */
export function useFocusTrap(
  open: Accessor<boolean>,
  container: Accessor<HTMLElement | undefined>,
  options?: {
    initialFocus?: () => HTMLElement | undefined;
    /** Where focus goes when the opener is gone after the close. */
    fallbackFocus?: () => HTMLElement | null;
  },
) {
  createEffect(() => {
    if (!open()) return;
    const root = container();
    if (!root) return;

    const opener = (document.activeElement as HTMLElement | null) ?? null;
    focusInitial(root, options?.initialFocus?.());
    const onKeyDown = (event: KeyboardEvent) => wrapTab(root, event);
    root.addEventListener('keydown', onKeyDown);

    onCleanup(() => {
      root.removeEventListener('keydown', onKeyDown);
      restoreFocus(opener, options?.fallbackFocus);
    });
  });
}
