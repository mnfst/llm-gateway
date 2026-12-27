import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@solidjs/testing-library';
import { Suspense, type Component } from 'solid-js';
import { hasReloaded, rememberReload } from '../../src/services/chunk-reload-flag';
import { lazyReload } from '../../src/services/lazy-reload';

vi.mock('../../src/components/PageLoadError.jsx', () => ({
  default: (props: { chunk: string }) => <p data-testid="load-error">{props.chunk}</p>,
}));

type Factory = () => Promise<{ default: Component }>;
const Page: Component = () => <p>the page</p>;
const loads: Factory = () => Promise.resolve({ default: Page });

const mount = (Lazy: Component) =>
  render(() => (
    <Suspense>
      <Lazy />
    </Suspense>
  ));

describe('lazyReload', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => vi.restoreAllMocks());

  it('renders the page and forgets an earlier reload of the same chunk', async () => {
    rememberReload(String(loads));
    mount(lazyReload(loads));
    expect(await screen.findByText('the page')).toBeDefined();
    expect(hasReloaded(String(loads))).toBe(false);
  });

  it('shows the load error, and logs the cause, when the import fails', async () => {
    const error = new TypeError('Failed to fetch dynamically imported module');
    const fails: Factory = () => Promise.reject(error);
    mount(lazyReload(fails));
    expect((await screen.findByTestId('load-error')).textContent).toBe(String(fails));
    expect(console.error).toHaveBeenCalledWith(error);
  });

  it('does not run a failed import again: the browser would answer from its cache', async () => {
    const factory = vi.fn<Factory>().mockRejectedValue(new Error('offline'));
    const Lazy = lazyReload(factory);
    await Lazy.preload();
    mount(Lazy);
    expect(await screen.findByTestId('load-error')).toBeDefined();
    expect(factory).toHaveBeenCalledOnce();
  });

  it('keeps loading other pages after a script failed', async () => {
    await lazyReload(() => Promise.reject(new Error('offline'))).preload();
    mount(lazyReload(loads));
    expect(await screen.findByText('the page')).toBeDefined();
  });

  // Last: a failed stylesheet is remembered as long as the document lives.
  it('asks for a new document for later pages once a stylesheet failed', async () => {
    const css = new Error('Unable to preload CSS for /assets/overview.css');
    await lazyReload(() => Promise.reject(css)).preload();
    mount(lazyReload(loads));
    expect(await screen.findByTestId('load-error')).toBeDefined();
  });
});
