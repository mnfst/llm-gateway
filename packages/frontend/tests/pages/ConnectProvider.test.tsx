import { render, waitFor } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route, useLocation } from '@solidjs/router';
import { describe, expect, it } from 'vitest';
import ConnectProvider from '../../src/pages/ConnectProvider';

async function open(query: string) {
  let location!: ReturnType<typeof useLocation>;
  const history = createMemoryHistory();
  history.set({ value: `/connect-provider?${query}` });
  render(() => (
    <MemoryRouter history={history}>
      <Route path="/connect-provider" component={ConnectProvider} />
      <Route
        path="/models"
        component={() => {
          location = useLocation();
          return <p />;
        }}
      />
    </MemoryRouter>
  ));
  await waitFor(() => expect(location).toBeTruthy());
  return location;
}

describe('ConnectProvider', () => {
  it.each([
    ['provider=anthropic', 'connect:api_key:anthropic'],
    ['provider=ollama', 'connect:local:ollama'],
    ['provider=copilot', 'connect:subscription:copilot'],
    ['provider=nobody', 'add'],
    ['provider=custom', 'connect:custom'],
    ['', 'connect:custom'],
  ])('opens the form of %s on the Models page', async (query, panel) => {
    const location = await open(query);
    expect(location.query.panel).toBe(panel);
  });

  it('keeps the key of the link out of the address', async () => {
    const location = await open(
      'name=Groq&baseUrl=https://api.groq.com/v1&apiKey=sk-test&models=a',
    );
    expect(location.search).not.toContain('sk-test');
  });
});
