import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetStatus = vi.fn();
const mockGetAgents = vi.fn();
const mockGetDeprecations = vi.fn();

vi.mock('@solidjs/router', () => ({
  A: (props: any) => (
    <a href={props.href} class={props.class} classList={props.classList} onClick={props.onClick}>
      {props.children}
    </a>
  ),
}));

vi.mock('../../src/services/api/analytics.js', () => ({
  RECOVERED_REQUESTS_TOOLTIP: 'Successful requests that were recovered by Autofix or fallback.',
  REQUEST_SUCCESS_RATE_TOOLTIP:
    'Successful requests over all requests. Recovered requests count as successful.',
  totalAttemptsTooltip: (doctor: boolean) =>
    doctor
      ? 'Every provider call counts here, including fallback retries and autofixed attempts. One request can produce several attempts.'
      : 'Every provider call counts here, including fallback retries. One request can produce several attempts.',
  MODEL_SUCCESS_RATE_TOOLTIP: 'Successful attempts over all attempts for this model.',
  PROVIDER_SUCCESS_RATE_TOOLTIP: 'Successful attempts over all attempts for this provider.',
  CONNECTION_SUCCESS_RATE_TOOLTIP_30D:
    'Successful attempts over all attempts for this connection, over the last 30 days.',
  CONNECTION_SUCCESS_RATE_TOOLTIP:
    'Successful attempts over all attempts for this connection, on the filtered period.',
  CONNECTION_HARNESS_SUCCESS_RATE_TOOLTIP:
    'Successful attempts over all attempts for this harness on this connection.',
  HARNESS_SUCCESS_RATE_TOOLTIP: 'Successful requests over all requests for this harness.',
  HARNESS_TOTAL_REQUESTS_TOOLTIP:
    'Logical requests from this harness, one per call, whatever the number of attempts.',
  attemptSuccessRate: (row: { attempts: number; succeeded?: number }) =>
    !row.attempts || row.succeeded == null ? null : row.succeeded / row.attempts,
  getWorkspaceAutofixStatus: (...args: unknown[]) => mockGetStatus(...args),
}));

vi.mock('../../src/services/api.js', () => ({
  getAgents: (...args: unknown[]) => mockGetAgents(...args),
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
    mockGetStatus.mockResolvedValue({
      any_enabled: false,
      enabled_agents: [],
    });
    mockGetAgents.mockResolvedValue({
      agents: [{ agent_name: 'demo', display_name: 'Demo agent' }],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const IMMINENT_KEY = 'deprecation|alpha|openai|gpt-4o-mini-tts|imminent';
  const autofixEverywhere = () =>
    mockGetStatus.mockResolvedValue({ any_enabled: true, enabled_agents: ['demo'] });

  it('lists a routed model close to its shutdown and marks it read by its own key', async () => {
    autofixEverywhere();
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
    expect(link.getAttribute('href')).toBe('/harnesses/alpha/routing');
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
    autofixEverywhere();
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

  it('lists deprecations above the Autofix items, which keep working', async () => {
    mockGetDeprecations.mockResolvedValue({ items: [], routed: [routed()] });
    const { container } = render(() => <NotificationBell />);

    await waitFor(() => expect(mockGetDeprecations).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByLabelText('Notifications')).toBeDefined());
    fireEvent.click(screen.getByLabelText('Notifications'));
    await waitFor(() =>
      expect(container.querySelectorAll('a.notif-dropdown__item')).toHaveLength(2),
    );

    const [first, second] = [...container.querySelectorAll('a.notif-dropdown__item')];
    expect(first?.textContent).toContain('retires in 12 days');
    expect(second?.textContent).toContain('Autofix is inactive on');
    expect(second?.getAttribute('href')).toBe('/harnesses/demo/settings?highlight=autofix');
  });

  it('stays hidden for routed models that are only scheduled or deprecated', async () => {
    autofixEverywhere();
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

    // the Autofix status polls every minute; deprecations do not follow it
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

  it('keeps the Autofix items when loading deprecations fails', async () => {
    mockGetDeprecations.mockRejectedValue(new Error('offline'));
    render(() => <NotificationBell />);

    await waitFor(() => expect(screen.getByLabelText('Notifications')).toBeDefined());
    fireEvent.click(screen.getByLabelText('Notifications'));
    expect(screen.getByText(/Autofix is inactive on/)).toBeDefined();
  });
});
