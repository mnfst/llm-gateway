import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRoot, createSignal } from 'solid-js';
import { useFocusTrap } from '../../src/services/use-focus-trap';

/**
 * Helper: builds a container with N focusable buttons + an "outside" button
 * that lives in the document but outside the trap. Returns dispose to tear
 * down the Solid root cleanly.
 */
function setupTrap(opts: {
  childCount: number;
  containerTabIndex?: number;
}) {
  const outside = document.createElement('button');
  outside.textContent = 'outside';
  document.body.appendChild(outside);
  outside.focus();

  const container = document.createElement('div');
  if (opts.containerTabIndex !== undefined) {
    container.tabIndex = opts.containerTabIndex;
  }
  for (let i = 0; i < opts.childCount; i++) {
    const btn = document.createElement('button');
    btn.textContent = `child-${i}`;
    container.appendChild(btn);
  }
  document.body.appendChild(container);

  const [open, setOpen] = createSignal(false);
  const dispose = createRoot((d) => {
    useFocusTrap(open, () => container);
    return d;
  });

  return {
    container,
    outside,
    open,
    setOpen,
    cleanup: () => {
      dispose();
      container.remove();
      outside.remove();
    },
  };
}

describe('useFocusTrap', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('does nothing when the container accessor returns undefined', () => {
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();

    const [open, setOpen] = createSignal(false);
    const dispose = createRoot((d) => {
      useFocusTrap(open, () => undefined);
      return d;
    });

    setOpen(true);
    // Focus stays where it was — there is no container to redirect into.
    expect(document.activeElement).toBe(outside);
    dispose();
    outside.remove();
  });

  it('focuses the container itself when it has no focusable children but has tabindex', () => {
    const t = setupTrap({ childCount: 0, containerTabIndex: -1 });
    t.setOpen(true);
    expect(document.activeElement).toBe(t.container);
    t.cleanup();
  });

  it('does not move focus when there are no children and no tabindex', () => {
    const t = setupTrap({ childCount: 0 });
    t.setOpen(true);
    // Focus stays on the outside button — nothing in the container can take it.
    expect(document.activeElement).toBe(t.outside);
    t.cleanup();
  });

  it('does not intercept Tab when focus is between first and last (lets the browser handle it)', () => {
    const t = setupTrap({ childCount: 3 });
    t.setOpen(true);
    const buttons = Array.from(t.container.querySelectorAll('button'));
    const middle = buttons[1]!;
    middle.focus();

    const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    t.container.dispatchEvent(ev);

    // Focus stays on middle because the trap only wraps at the edges.
    expect(document.activeElement).toBe(middle);
    t.cleanup();
  });

  it('handles a null document.activeElement gracefully on open', () => {
    // Force a null activeElement by snapshotting via Object.defineProperty.
    const original = Object.getOwnPropertyDescriptor(Document.prototype, 'activeElement');
    Object.defineProperty(document, 'activeElement', { configurable: true, get: () => null });

    const container = document.createElement('div');
    container.tabIndex = -1;
    document.body.appendChild(container);

    const [open, setOpen] = createSignal(false);
    const dispose = createRoot((d) => {
      useFocusTrap(open, () => container);
      return d;
    });

    expect(() => setOpen(true)).not.toThrow();

    // Restore activeElement so cleanup doesn't trip.
    if (original) Object.defineProperty(Document.prototype, 'activeElement', original);
    dispose();
    container.remove();
  });
});
