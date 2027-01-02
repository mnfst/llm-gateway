import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetDeprecations = vi.fn();
const mockGetBroken = vi.fn();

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
  getBrokenSubscriptions: (...args: unknown[]) => mockGetBroken(...args),
}));

vi.mock('../../src/services/sse.js', async () => {
  const { createSignal } = await import('solid-js');
  const [routingPing, setRoutingPing] = createSignal(0);
  return { agentPing: () => 0, routingPing, __setRoutingPing: setRoutingPing };
});

import NotificationBell from '../../src/components/NotificationBell';
import {
  brokenSubscriptions,
  resetBrokenSubscriptionsStore,
} from '../../src/services/broken-subscriptions-store.js';
import { resetModelDeprecationsStore } from '../../src/services/model-deprecations-store.js';
import { routed } from '../services/model-deprecation-fixtures.js';
import * as sse from '../../src/services/sse.js';

const setRoutingPing = (sse as unknown as { __setRoutingPing: (n: number) => void })
  .__setRoutingPing;

const broken = (over: Record<string, string> = {}) => ({
  id: 'conn-1',
  provider: 'openai',
  label: 'Default',
  failed_at: '2027-01-02T10:00:00.000Z',
  ...over,
});

describe('NotificationBell broken subscriptions', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.clear();
    resetModelDeprecationsStore();
    resetBrokenSubscriptionsStore();
    mockGetDeprecations.mockReset();
    mockGetDeprecations.mockResolvedValue({ items: [], routed: [] });
    mockGetBroken.mockReset();
    mockGetBroken.mockResolvedValue({ connections: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const KEY = 'subscription|conn-1|2027-01-02T10:00:00.000Z';
  const LINE = /can no longer sign in/;

  it('lists a subscription whose sign-in stopped working and links to its connection', async () => {
    mockGetBroken.mockResolvedValue({ connections: [broken()] });
    const { container } = render(() => <NotificationBell />);

    await waitFor(() => expect(screen.getByLabelText('Notifications')).toBeDefined());
    expect(screen.getByLabelText('Notifications').querySelector('span')).not.toBeNull();
    fireEvent.click(screen.getByLabelText('Notifications'));

    const item = container.querySelector('a.notif-dropdown__item') as HTMLAnchorElement;
    expect(item.getAttribute('href')).toBe('/providers/connections/conn-1');
    expect(item.querySelector('strong')?.textContent).toBe('OpenAI subscription');
    expect(item.textContent).toContain('Disconnect it, then sign in again.');

    fireEvent.click(item);
    expect(JSON.parse(localStorage.getItem('manifest_notif_read') as string)).toEqual([KEY]);
    expect(screen.getByLabelText('Notifications').querySelector('span')).toBeNull();
  });

  it('puts it before a model that is about to retire', async () => {
    mockGetBroken.mockResolvedValue({ connections: [broken()] });
    mockGetDeprecations.mockResolvedValue({ items: [], routed: [routed()] });
    const { container } = render(() => <NotificationBell />);

    await waitFor(() => expect(screen.getByLabelText('Notifications')).toBeDefined());
    fireEvent.click(screen.getByLabelText('Notifications'));

    await waitFor(() =>
      expect(container.querySelectorAll('a.notif-dropdown__item')).toHaveLength(2),
    );
    const leads = [...container.querySelectorAll('a.notif-dropdown__item strong')].map(
      (el) => el.textContent,
    );
    expect(leads).toEqual(['OpenAI subscription', 'gpt-4o-mini-tts']);
  });

  it('shows the same connection as unread again when it fails after a new sign-in', async () => {
    localStorage.setItem('manifest_notif_read', JSON.stringify([KEY]));
    mockGetBroken.mockResolvedValue({
      connections: [broken({ failed_at: '2027-01-05T09:00:00.000Z' })],
    });
    render(() => <NotificationBell />);

    await waitFor(() => expect(screen.getByLabelText('Notifications')).toBeDefined());
    expect(screen.getByLabelText('Notifications').querySelector('span')).not.toBeNull();
  });

  // The gateway sends a routing event when it marks a connection as failing.
  it('reads the connections again on a routing event, and drops a fixed one', async () => {
    mockGetBroken.mockResolvedValue({ connections: [broken()] });
    render(() => <NotificationBell />);
    await waitFor(() => expect(screen.getByLabelText('Notifications')).toBeDefined());
    expect(mockGetBroken).toHaveBeenCalledTimes(1);

    mockGetBroken.mockResolvedValue({ connections: [] });
    setRoutingPing(1);

    await waitFor(() => expect(mockGetBroken).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByLabelText('Notifications')).toBeNull());
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it('forgets the connections when it goes away, so the next account starts empty', async () => {
    mockGetBroken.mockResolvedValue({ connections: [broken()] });
    const { unmount } = render(() => <NotificationBell />);
    await waitFor(() => expect(brokenSubscriptions()).toHaveLength(1));

    unmount();

    expect(brokenSubscriptions()).toEqual([]);
  });

  it('stays hidden when the connections cannot be read', async () => {
    mockGetBroken.mockRejectedValue(new Error('offline'));
    render(() => <NotificationBell />);

    await waitFor(() => expect(mockGetBroken).toHaveBeenCalled());
    expect(screen.queryByLabelText('Notifications')).toBeNull();
  });
});
