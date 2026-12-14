import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetDeprecations = vi.fn();

vi.mock('@solidjs/router', () => ({
  A: (props: any) => (
    <a href={props.href} class={props.class} classList={props.classList} onClick={props.onClick}>
      {props.children}
    </a>
  ),
}));

vi.mock('../../src/services/api/model-deprecations.js', () => ({
  getModelDeprecations: (...args: unknown[]) => mockGetDeprecations(...args),
}));

vi.mock('../../src/services/sse.js', async () => {
  const { createSignal } = await import('solid-js');
  const [messagePing, setMessagePing] = createSignal(0);
  return {
    messagePing,
    agentPing: () => 0,
    routingPing: () => 0,
    __setMessagePing: setMessagePing,
  };
});

import NotificationBell from '../../src/components/NotificationBell';
import { resetModelDeprecationsStore } from '../../src/services/model-deprecations-store.js';
import { routed } from '../services/model-deprecation-fixtures.js';

describe('NotificationBell', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.clear();
    resetModelDeprecationsStore();
    mockGetDeprecations.mockReset();
    mockGetDeprecations.mockResolvedValue({ items: [], routed: [routed()] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const ITEM = /retires in 12 days/;

  it('never lists Autofix items', async () => {
    const { container } = render(() => <NotificationBell />);
    await waitFor(() => expect(screen.getByLabelText('Notifications')).toBeDefined());
    fireEvent.click(screen.getByLabelText('Notifications'));
    expect(container.querySelectorAll('a.notif-dropdown__item')).toHaveLength(1);
    expect(screen.queryByText(/Autofix/)).toBeNull();
  });

  it('hides itself when nothing needs attention', async () => {
    mockGetDeprecations.mockResolvedValue({ items: [], routed: [] });
    render(() => <NotificationBell />);
    await waitFor(() => expect(mockGetDeprecations).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.queryByLabelText('Notifications')).toBeNull();
  });

  it('closes on an outside click', async () => {
    render(() => <NotificationBell />);
    await waitFor(() => expect(screen.getByLabelText('Notifications')).toBeDefined());
    fireEvent.click(screen.getByLabelText('Notifications'));
    expect(screen.getByText(ITEM)).toBeDefined();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByText(ITEM)).toBeNull();
  });

  it('recovers from unread-state storage failures', async () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(() => <NotificationBell />);
    await waitFor(() => expect(screen.getByLabelText('Notifications')).toBeDefined());
    expect(screen.getByLabelText('Notifications').querySelector('span')).not.toBeNull();
    getItem.mockRestore();
  });

  it('keeps working when marking a notification read cannot persist', async () => {
    render(() => <NotificationBell />);
    await waitFor(() => expect(screen.getByLabelText('Notifications')).toBeDefined());
    fireEvent.click(screen.getByLabelText('Notifications'));
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    fireEvent.click(screen.getByText(ITEM).closest('a')!);
    expect(screen.queryByText(ITEM)).toBeNull();
    setItem.mockRestore();
  });
});
