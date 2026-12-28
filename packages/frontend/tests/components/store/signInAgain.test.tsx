import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getUrl: vi.fn(),
  submitCallback: vi.fn(),
  startAnthropicOAuth: vi.fn(),
  submitAnthropicOAuth: vi.fn(),
  getAnthropicOAuthPending: vi.fn(),
  start: vi.fn(),
  poll: vi.fn(),
  connectProvider: vi.fn(),
  copilotDeviceCode: vi.fn(),
  copilotPollToken: vi.fn(),
}));
vi.mock('../../../src/services/api.js', () => ({
  ...api,
  getPopupOauthApi: () => ({ getUrl: api.getUrl, submitCallback: api.submitCallback }),
  getDeviceCodeApi: () => ({ start: api.start, poll: api.poll, hasRegion: false }),
}));
vi.mock('../../../src/services/toast-store.js', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import SignInAgain, { signsIn } from '../../../src/components/store/SignInAgain';
import type { Connection } from '../../../src/services/connections';

const connection = (over: Partial<Connection>): Connection => ({
  id: 'c1',
  provider: 'openai',
  name: 'OpenAI',
  label: 'Work',
  authType: 'subscription',
  logoId: 'openai',
  custom: false,
  active: true,
  modelCount: 2,
  modelsFetchedAt: null,
  updatedAt: null,
  ...over,
});
const onDone = vi.fn();
const show = (provider: string) =>
  render(() => (
    <SignInAgain connection={connection({ provider })} agentName="Playground" onDone={onDone} />
  ));
const popup = { closed: false, close: vi.fn(), opener: {}, location: { replace: vi.fn() } };

beforeEach(() => {
  onDone.mockReset();
  for (const mock of Object.values(api)) mock.mockReset().mockResolvedValue({});
  vi.stubGlobal(
    'open',
    vi.fn(() => popup),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('signsIn', () => {
  it('is for a subscription that signs in, not for one with a key to paste', () => {
    expect(signsIn(connection({}))).toBe(true);
    expect(signsIn(connection({ provider: 'copilot' }))).toBe(true);
    expect(signsIn(connection({ provider: 'zai' }))).toBe(false);
    expect(signsIn(connection({ authType: 'api_key' }))).toBe(false);
    expect(signsIn(connection({ provider: 'gone' }))).toBe(false);
  });
});

describe('SignInAgain', () => {
  it('sends the new tokens of a popup sign-in to the same connection', async () => {
    api.getUrl.mockResolvedValue({ url: 'https://auth.example/authorize?state=s1' });
    show('openai');
    fireEvent.click(screen.getByText('Log in with OpenAI'));
    const input = await screen.findByLabelText('Authorization code or callback URL');
    expect(api.getUrl).toHaveBeenCalledWith('Playground', 'Work', undefined);
    await new Promise((resolve) => setTimeout(resolve, 2100));
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.input(input, {
      target: { value: 'http://localhost:1455/auth/callback?code=abc&state=s1' },
    });
    fireEvent.click(screen.getByText('Connect'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('sends a pasted Claude code to the same connection', async () => {
    show('anthropic');
    fireEvent.input(screen.getByLabelText('Anthropic authorization code'), {
      target: { value: 'code#state' },
    });
    fireEvent.click(screen.getByText('Connect'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.submitAnthropicOAuth).toHaveBeenCalledWith(
      'Playground',
      'code#state',
      'state',
      'Work',
      undefined,
    );
  });

  it('sends a device code approval to the same connection', async () => {
    api.start.mockResolvedValue({
      flowId: 'f1',
      userCode: 'AAAA',
      verificationUri: 'https://verify.example',
      expiresAt: Date.now() + 60_000,
      pollIntervalMs: 5,
    });
    api.poll.mockResolvedValue({ status: 'success' });
    show('minimax');
    fireEvent.click(screen.getByRole('button', { name: /MiniMax/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.start.mock.calls[0]).toEqual([
      'Playground',
      expect.objectContaining({ label: 'Work' }),
    ]);
  });

  it('sends a GitHub Copilot token to the same connection', async () => {
    vi.useFakeTimers();
    api.copilotDeviceCode.mockResolvedValue({
      device_code: 'dc',
      user_code: 'AAAA',
      verification_uri: 'https://github.example',
      interval: 5,
    });
    api.copilotPollToken.mockResolvedValue({ status: 'complete' });
    show('copilot');
    fireEvent.click(screen.getByText('Sign in with GitHub'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.copilotPollToken).toHaveBeenCalledWith('Playground', 'dc', 'Work', undefined);
    expect(onDone).toHaveBeenCalled();
  });
});
