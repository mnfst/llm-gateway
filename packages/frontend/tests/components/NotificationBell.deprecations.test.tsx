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

vi.mock('../../src/services/api/broken-subscriptions.js', () => ({
  getBrokenSubscriptions: () => Promise.resolve({ connections: [] }),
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
import * as sse from '../../src/services/sse.js';

const setMessagePing = (sse as unknown as { __setMessagePing: (n: number) => void })
  .__setMessagePing;

describe('NotificationBell model deprecations', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.clear();
    resetModelDeprecationsStore();
    mockGetDeprecations.mockReset();
    mockGetDeprecations.mockResolvedValue({ items: [], routed: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const IMMINENT_KEY = 'deprecation|alpha|openai|gpt-4o-mini-tts|imminent';
  it('lists a routed model close to its shutdown and marks it read by its own key', async () => {
    mockGetDeprecations.mockResolvedValue({ items: [], routed: [routed()] });
    const { container } = render(() => <NotificationBell />);

    await waitFor(() => expect(screen.getByLabelText('Notifications')).toBeDefined());
    // Unread: the bell carries its red dot.
    expect(screen.getByLabelText('Notifications').querySelector('span')).not.toBeNull();
    fireEvent.click(screen.getByLabelText('Notifications'));

    expect(container.querySelector('.notif-dropdown__header')?.textContent).toBe('Notifications');
    const link = container.querySelector('a.notif-dropdown__item')!;
    expect(link.textContent).toBe(
      "gpt-4o-mini-tts retires in 12 days. It is the primary model of Alpha's Standard tier.",
    );
    expect(link.querySelector('strong')?.textContent).toBe('gpt-4o-mini-tts');
    expect(link.getAttribute('href')).toBe('/keys/alpha/routing');
    expect(link.querySelector('.notif-dropdown__dot')).not.toBeNull();

    fireEvent.click(link);
    expect(JSON.parse(localStorage.getItem('manifest_notif_read')!)).toEqual([IMMINENT_KEY]);
    expect(screen.getByLabelText('Notifications').querySelector('span')).toBeNull();

    fireEvent.click(screen.getByLabelText('Notifications'));
    const readLink = container.querySelector('a.notif-dropdown__item')!;
    expect(readLink.classList.contains('notif-dropdown__item--read')).toBe(true);
    expect(readLink.querySelector('.notif-dropdown__dot')).toBeNull();
  });

  it('shows a model read as imminent again, unread, once it is retired', async () => {
    localStorage.setItem('manifest_notif_read', JSON.stringify([IMMINENT_KEY]));
    mockGetDeprecations.mockResolvedValueOnce({ items: [], routed: [routed()] }).mockResolvedValue({
      items: [],
      routed: [routed({ level: 'retired', days_until_shutdown: 0 })],
    });
    const { container } = render(() => <NotificationBell />);

    await waitFor(() => expect(screen.getByLabelText('Notifications')).toBeDefined());
    expect(screen.getByLabelText('Notifications').querySelector('span')).toBeNull();

    await vi.advanceTimersByTimeAsync(60 * 60_000);
    await waitFor(() =>
      expect(screen.getByLabelText('Notifications').querySelector('span')).not.toBeNull(),
    );
    fireEvent.click(screen.getByLabelText('Notifications'));
    const link = container.querySelector('a.notif-dropdown__item')!;
    expect(link.textContent).toContain('gpt-4o-mini-tts was retired on Dec 9, 2026.');
    expect(link.querySelector('.notif-dropdown__dot')).not.toBeNull();
  });

  it('stays hidden for routed models that are only scheduled or deprecated', async () => {
    mockGetDeprecations.mockResolvedValue({
      items: [],
      routed: [routed({ level: 'scheduled' }), routed({ level: 'deprecated' })],
    });
    render(() => <NotificationBell />);

    await waitFor(() => expect(mockGetDeprecations).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.queryByLabelText('Notifications')).toBeNull();
  });

  it('refreshes once an hour, not every minute, and not when a message arrives', async () => {
    render(() => <NotificationBell />);
    await waitFor(() => expect(mockGetDeprecations).toHaveBeenCalledTimes(1));

    setMessagePing(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mockGetDeprecations).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(mockGetDeprecations).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(55 * 60_000);
    await waitFor(() => expect(mockGetDeprecations).toHaveBeenCalledTimes(2));
  });

  it('refetches after a save made in this tab', async () => {
    const { fetchMutate } = await import('../../src/services/api/core.js');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve('') }),
    );
    render(() => <NotificationBell />);
    await waitFor(() => expect(mockGetDeprecations).toHaveBeenCalledTimes(1));

    await fetchMutate('/routing/demo/tiers/standard', { method: 'PUT' });
    await waitFor(() => expect(mockGetDeprecations).toHaveBeenCalledTimes(2));
    vi.unstubAllGlobals();
  });

  it('stays hidden when loading deprecations fails', async () => {
    mockGetDeprecations.mockRejectedValue(new Error('offline'));
    render(() => <NotificationBell />);

    await waitFor(() => expect(mockGetDeprecations).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.queryByLabelText('Notifications')).toBeNull();
  });
});
