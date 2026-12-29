import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import PageLoadError from '../../src/components/PageLoadError';
import { hasReloaded, rememberReload } from '../../src/services/chunk-reload-flag';

const CHUNK = '() => import("./MessageLog.js")';
const TITLE = 'This page could not be loaded';
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const mount = () => render(() => <PageLoadError chunk={CHUNK} />);

describe('PageLoadError', () => {
  const reload = vi.fn();
  const fetchMock = vi.fn();

  beforeEach(() => {
    sessionStorage.clear();
    reload.mockReset();
    fetchMock.mockReset().mockResolvedValue({ status: 200 });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('location', { reload });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('reloads once by itself, without showing the error', async () => {
    mount();
    expect(screen.getByRole('status').textContent).toBe('Loading...');
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(hasReloaded(CHUNK)).toBe(true);
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it('shows the error after that reload, and reloads again only on request', async () => {
    rememberReload(CHUNK);
    mount();
    expect(screen.getByText(TITLE)).toBeDefined();
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Try again'));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it.each([
    ['offline', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a server that is down', () => Promise.resolve({ status: 502 })],
  ])('does not reload with %s, then reloads when back online', async (_name, answer) => {
    fetchMock.mockImplementation(answer);
    mount();
    expect(await screen.findByText(TITLE)).toBeDefined();
    fireEvent.click(screen.getByText('Try again'));
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(hasReloaded(CHUNK)).toBe(false);

    fetchMock.mockResolvedValue({ status: 200 });
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it('reloads when a login proxy redirects', async () => {
    fetchMock.mockResolvedValue({ status: 0, type: 'opaqueredirect' });
    mount();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it('does not reload a page the user already left', async () => {
    const { unmount } = mount();
    unmount();
    await settle();
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(reload).not.toHaveBeenCalled();
  });

  it('shows the error instead of reloading when the reload cannot be recorded', async () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    });
    mount();
    expect(await screen.findByText(TITLE)).toBeDefined();
    expect(reload).not.toHaveBeenCalled();
  });
});
