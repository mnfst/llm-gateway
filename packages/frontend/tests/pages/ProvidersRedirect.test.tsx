import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';

const mockSelfHosted = vi.fn();
vi.mock('../../src/services/setup-status.js', () => ({
  checkIsSelfHosted: () => mockSelfHosted(),
}));

import ProvidersRedirect, { providersHref } from '../../src/pages/providers/ProvidersRedirect';

describe('former provider addresses', () => {
  beforeEach(() => mockSelfHosted.mockResolvedValue(true));

  it.each([
    ['/providers/subscriptions', '', '/providers'],
    ['/providers/usage-based/', '', '/providers'],
    ['/providers/local', '', '/providers'],
    ['/providers/unknown', '', '/providers'],
    ['/providers/subscriptions', '?add=true', '/providers?panel=add:subscription'],
    ['/providers/unknown', '?add=true', '/providers?panel=add'],
    ['/providers/connections/c%201', '?range=7d', '/models/connections/c%201?range=7d'],
  ])('%s%s goes to %s', (path, search, href) => {
    expect(providersHref(path, search, true)).toBe(href);
  });

  it('shows no empty Local list on a cloud install', () => {
    expect(providersHref('/providers/local', '', false)).toBe('/providers');
    expect(providersHref('/providers/local', '?add=true', false)).toBe('/providers?panel=add');
  });

  it('replaces the address, once it knows the kind of install', async () => {
    const history = createMemoryHistory();
    history.set({ value: '/providers/local' });
    render(() => (
      <MemoryRouter history={history}>
        <Route path="/providers/*rest" component={ProvidersRedirect} />
        <Route path="/providers" component={() => <p>Providers</p>} />
      </MemoryRouter>
    ));
    await waitFor(() => expect(history.get()).toBe('/providers'));
  });
});
