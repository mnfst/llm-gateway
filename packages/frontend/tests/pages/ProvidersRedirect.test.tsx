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
    ['/providers', '', '/models'],
    ['/providers/subscriptions', '', '/models?type=subscription'],
    ['/providers/usage-based/', '', '/models?type=api_key'],
    ['/providers/local', '', '/models?type=local'],
    ['/providers/unknown', '', '/models'],
    ['/providers/subscriptions', '?add=true', '/models?panel=add:subscription'],
    ['/providers', '?add=true', '/models?panel=add'],
    ['/providers/connections/c%201', '?range=7d', '/models/connections/c%201?range=7d'],
  ])('%s%s goes to %s', (path, search, href) => {
    expect(providersHref(path, search, true)).toBe(href);
  });

  it('shows no empty Local list on a cloud install', () => {
    expect(providersHref('/providers/local', '', false)).toBe('/models');
    expect(providersHref('/providers/local', '?add=true', false)).toBe('/models?panel=add');
  });

  it('replaces the address, once it knows the kind of install', async () => {
    const history = createMemoryHistory();
    history.set({ value: '/providers/local' });
    render(() => (
      <MemoryRouter history={history}>
        <Route path={['/providers', '/providers/*rest']} component={ProvidersRedirect} />
        <Route path="/models" component={() => <p>Models</p>} />
      </MemoryRouter>
    ));
    await waitFor(() => expect(history.get()).toBe('/models?type=local'));
  });
});
