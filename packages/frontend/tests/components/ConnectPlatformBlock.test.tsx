import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import {
  BASE,
  mockGetAgentKey,
  mockToast,
  openManual,
  resetMocks,
  writeText,
} from './connect-platform-block.mocks';

vi.mock('../../src/services/api.js', async () =>
  (await import('./connect-platform-block.mocks')).apiMock(),
);
vi.mock('../../src/services/toast-store.js', async () =>
  (await import('./connect-platform-block.mocks')).toastMock(),
);
vi.mock('../../src/components/CopyButton.jsx', async () =>
  (await import('./connect-platform-block.mocks')).copyButtonMock(),
);
vi.mock('../../src/components/SetupStepAddProvider.jsx', async () =>
  (await import('./connect-platform-block.mocks')).stepsMock(),
);

import ConnectPlatformBlock from '../../src/components/ConnectPlatformBlock';

describe('ConnectPlatformBlock: the values', () => {
  beforeEach(resetMocks);

  it('shows the gateway URL and the API key it was given, each with a named copy button', () => {
    const { container } = render(() => (
      <ConnectPlatformBlock agentName="default" apiKey="mnfst_given" platform={null} />
    ));
    expect(screen.getByRole('heading', { name: 'Connect a platform' })).toBeDefined();
    expect(container.textContent).toContain(
      'Any OpenAI-compatible platform works with these two values.',
    );
    expect(container.textContent).toContain(BASE);
    expect(screen.getByTestId('connect-platform-secret').textContent).toBe('mnfst_given');
    const copies = screen.getAllByTestId('copy').map((b) => b.getAttribute('data-text'));
    expect(copies).toEqual([BASE, 'mnfst_given']);
    expect(screen.getAllByTestId('copy').map((b) => b.getAttribute('data-label'))).toEqual([
      'Copy URL',
      'Copy key',
    ]);
    expect(container.textContent).toContain('Gateway URL');
    expect(container.textContent).toContain('API key');
    // No platform: nothing to set up by hand beyond the two values.
    expect(screen.queryByText('Set up manually')).toBeNull();
    expect(mockGetAgentKey).not.toHaveBeenCalled();
    expect(screen.queryByTestId('platform-steps')).toBeNull();
  });

  it('masks the secret with the prefix the page already read', () => {
    render(() => (
      <ConnectPlatformBlock
        agentName="k"
        apiKey={null}
        keyPrefix="mnfst_dev-ot"
        platform={null}
        hideSecret
      />
    ));
    expect(screen.getByTestId('connect-platform-secret').textContent).toBe('mnfst_dev-ot...');
  });

  it('titles the Settings variant like the other settings sections, above its card', () => {
    const { container } = render(() => (
      <ConnectPlatformBlock agentName="k" apiKey="k" platform={null} variant="settings" />
    ));
    const title = screen.getByRole('heading', { name: 'Connect a platform' });
    expect(title.classList.contains('settings-section__title')).toBe(true);
    expect(container.querySelector('.connect-platform--settings')).not.toBeNull();
    expect(container.querySelector('.connect-platform__title')).toBeNull();
  });

  it('brings no title, sentence or card in a dialog that has its own', () => {
    const { container } = render(() => (
      <ConnectPlatformBlock agentName="k" apiKey="k" platform={null} variant="plain" />
    ));
    expect(screen.queryByRole('heading')).toBeNull();
    expect(container.textContent).not.toContain('Any OpenAI-compatible platform');
    const section = container.querySelector('.connect-platform--plain')!;
    expect(section.getAttribute('aria-label')).toBe('Connect a platform');
    expect(section.hasAttribute('aria-labelledby')).toBe(false);
  });

  it('never asks for the platform, and writes for the one the key has', async () => {
    render(() => <ConnectPlatformBlock agentName="k" apiKey="mnfst_given" platform="nanobot" />);
    expect(screen.queryByRole('button', { name: /platform/i })).toBeNull();
    expect(document.body.textContent).toContain('Written for Nanobot.');
    fireEvent.click(screen.getByText('Copy instructions'));
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0]![0]).toContain('To set up Nanobot:');
  });

  it('names no platform on a key that has none, or an unknown one', () => {
    const first = render(() => <ConnectPlatformBlock agentName="k" apiKey="k" platform={null} />);
    expect(document.body.textContent).not.toContain('Written for');
    first.unmount();
    render(() => <ConnectPlatformBlock agentName="k" apiKey="k" platform="retired-tool" />);
    expect(document.body.textContent).not.toContain('Written for');
    expect(screen.queryByText('Set up manually')).toBeNull();
  });

  it("follows the key's platform when it changes above", () => {
    const [platform, setPlatform] = createSignal<string | null>('openclaw');
    render(() => (
      <ConnectPlatformBlock
        agentName="coder"
        apiKey="mnfst_given"
        platform={platform()}
        hideSecret
      />
    ));
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getByTestId('connect-platform-text').textContent).toContain(
      'To set up OpenClaw:',
    );
    setPlatform('claude-code');
    expect(document.body.textContent).toContain('Written for Claude Code.');
    expect(screen.getByTestId('connect-platform-text').textContent).toContain(
      'To set up Claude Code:',
    );
    openManual();
    const steps = screen.getByTestId('platform-steps');
    expect(steps.getAttribute('data-platform')).toBe('claude-code');
    expect(steps.getAttribute('data-key')).toBe('mnfst_given');
    expect(steps.getAttribute('data-base-url')).toBe(BASE);
    expect(steps.getAttribute('data-hide')).toBe('true');
    expect(steps.getAttribute('data-agent')).toBe('coder');
    expect(steps.getAttribute('data-prefix')).toBe('mnfst_given');
  });

  it('reads the secret itself when the page has none, and shows it shortened when asked', async () => {
    render(() => <ConnectPlatformBlock agentName="my key" platform={null} hideSecret />);
    await vi.waitFor(() =>
      expect(screen.getByTestId('connect-platform-secret').textContent).toBe('mnfst_read_s...'),
    );
    expect(mockGetAgentKey).toHaveBeenCalledWith('my key');
    expect(screen.getAllByTestId('copy')[1]!.getAttribute('data-text')).toBe('mnfst_read_secret');
  });

  it('shows the prefix when only the prefix is readable, and nothing to copy', async () => {
    mockGetAgentKey.mockResolvedValue({ keyPrefix: 'mnfst_abc' });
    render(() => <ConnectPlatformBlock agentName="default" platform={null} />);
    await vi.waitFor(() =>
      expect(screen.getByTestId('connect-platform-secret').textContent).toBe('mnfst_abc...'),
    );
    expect(screen.getAllByTestId('copy')).toHaveLength(1);
    const copy = screen.getByText('Copy instructions') as HTMLButtonElement;
    expect(copy.disabled).toBe(true);
  });

  it('shows dots when the secret cannot be read', async () => {
    mockGetAgentKey.mockRejectedValue(new Error('nope'));
    render(() => <ConnectPlatformBlock agentName="default" platform="openclaw" />);
    await vi.waitFor(() =>
      expect(screen.getByTestId('connect-platform-secret').textContent).toBe('...'),
    );
    openManual();
    expect(screen.getByTestId('platform-steps').getAttribute('data-prefix')).toBe('');
  });

  it('shows the agent instructions on request, and hides them again', () => {
    render(() => <ConnectPlatformBlock agentName="bot" apiKey="mnfst_given" platform="openclaw" />);
    expect(screen.queryByTestId('connect-platform-text')).toBeNull();
    const show = screen.getByRole('button', { name: 'Show' });
    expect(show.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(show);
    const text = screen.getByTestId('connect-platform-text');
    expect(show.getAttribute('aria-controls')).toBe(text.id);
    expect(text.textContent).toContain(`Gateway URL: ${BASE}`);
    expect(text.textContent).toContain('API key: mnfst_given');
    expect(text.textContent).toContain('To set up OpenClaw:');
    const hide = screen.getByRole('button', { name: 'Hide' });
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(hide);
    expect(screen.queryByTestId('connect-platform-text')).toBeNull();
  });

  it('shows no more of the key in the text than in the row, and still copies it whole', async () => {
    render(() => (
      <ConnectPlatformBlock
        agentName="bot"
        apiKey="mnfst_given_secret"
        platform={null}
        hideSecret
      />
    ));
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    const text = screen.getByTestId('connect-platform-text').textContent!;
    expect(text).toContain('API key: mnfst_given_...');
    expect(text).not.toContain('mnfst_given_secret');
    fireEvent.click(screen.getByText('Copy instructions'));
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0]![0]).toContain('API key: mnfst_given_secret');
  });

  it('marks the gateway as OpenAI and Anthropic compatible', () => {
    render(() => <ConnectPlatformBlock agentName="bot" apiKey="k" platform={null} />);
    expect(screen.getByAltText('OpenAI compatible')).toBeDefined();
    expect(screen.getByAltText('Anthropic compatible')).toBeDefined();
  });

  it('keeps the by-hand steps behind a small link, closed by default', () => {
    render(() => <ConnectPlatformBlock agentName="bot" apiKey="k" platform="nanobot" />);
    expect(screen.queryByTestId('platform-steps')).toBeNull();
    const link = screen.getByText('Set up manually');
    expect(link.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(link);
    const steps = screen.getByTestId('platform-steps');
    expect(steps.getAttribute('data-platform')).toBe('nanobot');
    const hide = screen.getByText('Hide the manual setup');
    expect(hide.getAttribute('aria-controls')).toBe(steps.parentElement!.id);
    fireEvent.click(hide);
    expect(screen.queryByTestId('platform-steps')).toBeNull();
  });

  it('closes both sections when the page shows another key', () => {
    const [agentName, setAgentName] = createSignal('first');
    render(() => <ConnectPlatformBlock agentName={agentName()} apiKey="k" platform="nanobot" />);
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    openManual();
    setAgentName('second');
    expect(screen.queryByTestId('connect-platform-text')).toBeNull();
    expect(screen.queryByTestId('platform-steps')).toBeNull();
  });

  it('copies instructions for the agent, with the picked platform', async () => {
    render(() => <ConnectPlatformBlock agentName="bot" apiKey="mnfst_given" platform="openclaw" />);
    fireEvent.click(screen.getByText('Copy instructions'));
    await vi.waitFor(() => expect(mockToast.success).toHaveBeenCalledWith('Instructions copied'));
    const text = writeText.mock.calls[0]![0] as string;
    expect(text).toContain(`Gateway URL: ${BASE}`);
    expect(text).toContain('API key: mnfst_given');
    expect(text).toContain('To set up OpenClaw:');
  });

  it('says so when the clipboard refuses', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    render(() => <ConnectPlatformBlock agentName="bot" apiKey="mnfst_given" platform={null} />);
    fireEvent.click(screen.getByText('Copy instructions'));
    await vi.waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith('Could not copy the instructions'),
    );
  });

  it('does nothing on copy without a secret', () => {
    render(() => <ConnectPlatformBlock agentName="bot" apiKey={null} platform={null} />);
    const copy = screen.getByText('Copy instructions') as HTMLButtonElement;
    copy.disabled = false;
    fireEvent.click(copy);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("never shows the previous key's secret while it reads the next key's", async () => {
    const [agentName, setAgentName] = createSignal('first');
    render(() => <ConnectPlatformBlock agentName={agentName()} platform={null} />);
    await vi.waitFor(() =>
      expect(screen.getByTestId('connect-platform-secret').textContent).toBe('mnfst_read_secret'),
    );
    mockGetAgentKey.mockReturnValue(new Promise(() => {}));
    setAgentName('second');
    expect(screen.getByTestId('connect-platform-secret').textContent).toBe('...');
    expect(mockGetAgentKey).toHaveBeenLastCalledWith('second');
  });
});
