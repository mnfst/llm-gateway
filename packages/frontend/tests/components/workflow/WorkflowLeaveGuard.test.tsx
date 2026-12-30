import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';

type Leave = {
  defaultPrevented: boolean;
  preventDefault: () => void;
  retry: (force?: boolean) => void;
};
const router = { beforeLeave: (_event: Leave) => {} };
vi.mock('@solidjs/router', () => ({
  useBeforeLeave: (listener: (event: Leave) => void) => {
    router.beforeLeave = listener;
  },
}));

import WorkflowLeaveGuard from '../../../src/components/workflow/WorkflowLeaveGuard';

const retry = vi.fn();
/** A move to another page, as the router announces it. */
const leave = (prevented = false) => {
  const event: Leave = {
    defaultPrevented: prevented,
    preventDefault: vi.fn(() => {
      event.defaultPrevented = true;
    }),
    retry,
  };
  router.beforeLeave(event);
  return event;
};
const unload = () => {
  const event = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
  window.dispatchEvent(event);
  return event;
};

beforeEach(() => vi.clearAllMocks());

describe('WorkflowLeaveGuard', () => {
  it('lets the page be left when nothing is unsaved', () => {
    render(() => <WorkflowLeaveGuard dirty={false} />);
    expect(leave().defaultPrevented).toBe(false);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(unload().defaultPrevented).toBe(false);
  });

  it('asks before another page takes unsaved changes away, and stays by default', () => {
    render(() => <WorkflowLeaveGuard dirty />);
    expect(leave().defaultPrevented).toBe(true);
    const dialog = screen.getByRole('alertdialog', { name: 'Leave without saving?' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.textContent).toContain('They are lost if you leave this page.');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Stay' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(retry).not.toHaveBeenCalled();
  });

  it('leaves when told to, without asking again', () => {
    render(() => <WorkflowLeaveGuard dirty />);
    leave();
    fireEvent.click(screen.getByRole('button', { name: 'Leave without saving' }));
    expect(retry).toHaveBeenCalledExactlyOnceWith(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('stays on Escape, which nothing behind the dialog hears as its own', () => {
    render(() => <WorkflowLeaveGuard dirty />);
    leave();
    const other = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    document.dispatchEvent(other);
    expect(screen.getByRole('alertdialog')).toBeDefined();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(retry).not.toHaveBeenCalled();
  });

  it('leaves a move something else already stopped alone', () => {
    render(() => <WorkflowLeaveGuard dirty />);
    const event = leave(true);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('has the browser ask before the page is closed or reloaded, only while changes are unsaved', () => {
    const [dirty, setDirty] = createSignal(true);
    const { unmount } = render(() => <WorkflowLeaveGuard dirty={dirty()} />);
    expect(unload().defaultPrevented).toBe(true);
    setDirty(false);
    expect(unload().defaultPrevented).toBe(false);
    setDirty(true);
    unmount();
    expect(unload().defaultPrevented).toBe(false);
  });
});
