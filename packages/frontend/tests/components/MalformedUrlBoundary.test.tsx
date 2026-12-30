import { describe, it, expect } from 'vitest';
import { render, screen } from '@solidjs/testing-library';
import { MetaProvider } from '@solidjs/meta';
import { A, MemoryRouter, Route, createMemoryHistory } from '@solidjs/router';
import { ErrorBoundary } from 'solid-js';
import MalformedUrlBoundary from '../../src/components/MalformedUrlBoundary';

// Like the app shell: router links on every page, which decode the current path.
const Page = () => <A href="/overview">Overview</A>;
const Broken = () => {
  throw new Error('boom');
};
// A page that decodes a malformed segment itself.
const DecodesBadly = () => <>{decodeURIComponent('%')}</>;

function mount(path: string) {
  const history = createMemoryHistory();
  history.set({ value: path });
  return render(() => (
    <MetaProvider>
      <ErrorBoundary fallback={(error: Error) => <p data-testid="outer">{error.message}</p>}>
        <MemoryRouter history={history} root={MalformedUrlBoundary}>
          <Route path="/tags/:tagName/:tagValue" component={Page} />
          <Route path="/keys/:agentName" component={Page} />
          <Route path="/broken" component={Broken} />
          <Route path="/decodes" component={DecodesBadly} />
        </MemoryRouter>
      </ErrorBoundary>
    </MetaProvider>
  ));
}

describe('MalformedUrlBoundary', () => {
  it('renders the page normally for a well-formed path', () => {
    mount('/tags/pct/50%25');
    expect(screen.getByText('Overview')).toBeDefined();
    expect(screen.queryByText('Page not found')).toBeNull();
  });

  it.each(['/tags/pct/50%', '/keys/%E0%A4%A'])(
    'shows the not-found page for the malformed path %s',
    (path) => {
      mount(path);
      expect(screen.getByText('Page not found')).toBeDefined();
      expect(screen.getByRole('main').textContent).toContain('Page not found');
      const back = screen.getByText('Back to dashboard').closest('a')!;
      expect(back.getAttribute('href')).toBe('/');
      expect(back.hasAttribute('link')).toBe(false);
    },
  );

  it('lets a URIError raised on a well-formed path go on up', () => {
    mount('/decodes');
    expect(screen.getByTestId('outer').textContent).toContain('URI');
    expect(screen.queryByText('Page not found')).toBeNull();
  });

  it('lets any other error go on up', () => {
    mount('/broken');
    expect(screen.getByTestId('outer').textContent).toBe('boom');
    expect(screen.queryByText('Page not found')).toBeNull();
  });
});
