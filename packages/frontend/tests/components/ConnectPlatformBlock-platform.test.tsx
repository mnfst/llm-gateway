import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { AGENT_PLATFORMS, PLATFORM_LABELS } from 'manifest-shared';
import {
  mockSetAgentPlatform,
  mockToast,
  mockUpdateAgent,
  openManual,
  pick,
  resetMocks,
  select,
  trigger,
  BASE,
} from './connect-platform-block.mocks';

vi.mock('../../src/services/api.js', async () =>
  (await import('./connect-platform-block.mocks')).apiMock(),
);
vi.mock('../../src/services/toast-store.js', async () =>
  (await import('./connect-platform-block.mocks')).toastMock(),
);
vi.mock('../../src/services/agent-platform-store.js', async () =>
  (await import('./connect-platform-block.mocks')).platformStoreMock(),
);
vi.mock('../../src/components/CopyButton.jsx', async () =>
  (await import('./connect-platform-block.mocks')).copyButtonMock(),
);
vi.mock('../../src/components/SetupStepAddProvider.jsx', async () =>
  (await import('./connect-platform-block.mocks')).stepsMock(),
);

import ConnectPlatformBlock from '../../src/components/ConnectPlatformBlock';

describe('ConnectPlatformBlock: the platform', () => {
  beforeEach(resetMocks);

  it('shows each platform with its logo in the picker', () => {
    render(() => <ConnectPlatformBlock agentName="default" apiKey="k" platform={null} />);
    fireEvent.click(trigger());
    const openclaw = screen.getByRole('option', { name: PLATFORM_LABELS.openclaw });
    expect(openclaw.querySelector('img.platform-icon')).not.toBeNull();
  });

  it('lists every platform of AGENT_PLATFORMS, none picked for a key without a platform', () => {
    render(() => <ConnectPlatformBlock agentName="default" apiKey="k" platform={null} />);
    const options = Array.from(select().options).map((o) => o.value);
    expect(options).toEqual(['', ...AGENT_PLATFORMS]);
    expect(select().value).toBe('');
    expect(select().options[1]!.textContent).toBe(PLATFORM_LABELS[AGENT_PLATFORMS[0]]);
  });

  it("shows the saved platform's steps with both values filled in", () => {
    render(() => (
      <ConnectPlatformBlock
        agentName="coder"
        apiKey="mnfst_given"
        platform="claude-code"
        hideSecret
      />
    ));
    expect(select().value).toBe('claude-code');
    openManual();
    const steps = screen.getByTestId('platform-steps');
    expect(steps.getAttribute('data-platform')).toBe('claude-code');
    expect(steps.getAttribute('data-key')).toBe('mnfst_given');
    expect(steps.getAttribute('data-base-url')).toBe(BASE);
    expect(steps.getAttribute('data-hide')).toBe('true');
    expect(steps.getAttribute('data-agent')).toBe('coder');
    expect(steps.getAttribute('data-prefix')).toBe('mnfst_given');
  });

  it('treats an unknown saved platform as no platform', () => {
    render(() => <ConnectPlatformBlock agentName="default" apiKey="k" platform="retired-tool" />);
    expect(select().value).toBe('');
    expect(screen.queryByTestId('platform-steps')).toBeNull();
  });

  it('saves a picked platform on a key that has none, with its category', async () => {
    const onPlatformSaved = vi.fn();
    render(() => (
      <ConnectPlatformBlock
        agentName="default"
        apiKey="k"
        platform={null}
        onPlatformSaved={onPlatformSaved}
      />
    ));
    pick('claude-code');
    openManual();
    expect(screen.getByTestId('platform-steps').getAttribute('data-platform')).toBe('claude-code');
    await vi.waitFor(() => expect(onPlatformSaved).toHaveBeenCalledWith('claude-code'));
    expect(mockUpdateAgent).toHaveBeenCalledWith('default', {
      agent_platform: 'claude-code',
      agent_category: 'coding',
    });
    expect(mockSetAgentPlatform).toHaveBeenCalledWith('claude-code', 'coding');
    expect(mockToast.success).toHaveBeenCalledWith("Claude Code saved as this key's platform");
  });

  it('shows no warning after saving: the platform is not a tag', async () => {
    const onPlatformSaved = vi.fn();
    render(() => (
      <ConnectPlatformBlock
        agentName="default"
        apiKey="k"
        platform={null}
        onPlatformSaved={onPlatformSaved}
      />
    ));
    pick('hermes');
    await vi.waitFor(() => expect(onPlatformSaved).toHaveBeenCalledWith('hermes'));
    expect(mockToast.success).toHaveBeenCalledWith("Hermes Agent saved as this key's platform");
    expect(mockToast.warning).not.toHaveBeenCalled();
    expect(mockUpdateAgent.mock.calls[0]![1]).not.toHaveProperty('tags');
  });

  it('keeps the key as it was when saving fails', async () => {
    mockUpdateAgent.mockRejectedValue(new Error('down'));
    const onPlatformSaved = vi.fn();
    render(() => (
      <ConnectPlatformBlock
        agentName="default"
        apiKey="k"
        platform={null}
        onPlatformSaved={onPlatformSaved}
      />
    ));
    pick('openclaw');
    await vi.waitFor(() => expect(mockUpdateAgent).toHaveBeenCalled());
    await vi.waitFor(() => expect(select().disabled).toBe(false));
    expect(onPlatformSaved).not.toHaveBeenCalled();
    expect(mockSetAgentPlatform).not.toHaveBeenCalled();
    // The unsaved pick is dropped: the picker shows the saved platform (none) again.
    expect(select().value).toBe('');
  });

  it('saves without a category when none matches, and saves nothing for "Pick a platform"', async () => {
    const { categoryForPlatform } = await import('manifest-shared');
    render(() => <ConnectPlatformBlock agentName="default" apiKey="k" platform={null} />);
    pick('');
    expect(mockUpdateAgent).not.toHaveBeenCalled();
    pick('curl');
    await vi.waitFor(() => expect(mockUpdateAgent).toHaveBeenCalled());
    const category = categoryForPlatform('curl');
    expect(mockUpdateAgent).toHaveBeenCalledWith('default', {
      agent_platform: 'curl',
      ...(category ? { agent_category: category } : {}),
    });
  });

  it('offers to switch a key that already has another platform, and saves on request', async () => {
    const onPlatformSaved = vi.fn();
    render(() => (
      <ConnectPlatformBlock
        agentName="bot"
        apiKey="k"
        platform="openclaw"
        onPlatformSaved={onPlatformSaved}
      />
    ));
    pick('hermes');
    expect(mockUpdateAgent).not.toHaveBeenCalled();
    openManual();
    expect(screen.getByTestId('platform-steps').getAttribute('data-platform')).toBe('hermes');
    expect(document.body.textContent).toContain('This key is set up for OpenClaw.');
    fireEvent.click(screen.getByText('Use Hermes Agent instead'));
    await vi.waitFor(() => expect(onPlatformSaved).toHaveBeenCalledWith('hermes'));
    expect(mockUpdateAgent).toHaveBeenCalledWith('bot', {
      agent_platform: 'hermes',
      agent_category: 'personal',
    });
  });

  it('offers no switch when the saved platform is picked again', () => {
    render(() => <ConnectPlatformBlock agentName="bot" apiKey="k" platform="openclaw" />);
    pick('openclaw');
    expect(document.body.textContent).not.toContain('This key is set up for');
  });

  it('forgets a platform picked for one key when the page shows another', () => {
    const [agentName, setAgentName] = createSignal('first');
    render(() => <ConnectPlatformBlock agentName={agentName()} apiKey="k" platform="openclaw" />);
    pick('hermes');
    openManual();
    expect(screen.getByTestId('platform-steps').getAttribute('data-platform')).toBe('hermes');
    setAgentName('second');
    expect(select().value).toBe('openclaw');
    openManual();
    expect(screen.getByTestId('platform-steps').getAttribute('data-platform')).toBe('openclaw');
    expect(document.body.textContent).not.toContain('This key is set up for');
  });
});
