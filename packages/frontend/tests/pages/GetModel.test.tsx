import { describe, expect, it, beforeEach } from 'vitest';
import { render } from '@solidjs/testing-library';
import { MemoryRouter, Route, createMemoryHistory, useLocation } from '@solidjs/router';
import GetModel from '../../src/pages/GetModel';

const Where = () => {
  const location = useLocation();
  return <div data-testid="where">{location.pathname}</div>;
};

const open = (path: string) => {
  const history = createMemoryHistory();
  history.set({ value: path });
  return render(() => (
    <MemoryRouter history={history}>
      <Route path="/get/model/:maker/:slug" component={GetModel} />
      <Route path="*rest" component={Where} />
    </MemoryRouter>
  ));
};

describe('GetModel', () => {
  beforeEach(() => localStorage.clear());

  it("opens the model's page and remembers it for after sign-up", async () => {
    const { findByTestId } = open('/get/model/anthropic/claude-opus-4-6');
    expect((await findByTestId('where')).textContent).toBe('/models/anthropic/claude-opus-4-6');
    expect(JSON.parse(localStorage.getItem('manifest_pending_destination')!).path).toBe(
      '/models/anthropic/claude-opus-4-6',
    );
  });

  it('opens the list for an address that names no model', async () => {
    const { findByTestId } = open('/get/model/anthropic/%3Cscript%3E');
    expect((await findByTestId('where')).textContent).toBe('/models');
  });
});
