import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@solidjs/testing-library';
import { AGENT_PLATFORMS, PLATFORM_LABELS } from 'manifest-shared';

const mockGetAgentKey = vi.fn();
const mockUpdateAgent = vi.fn();
vi.mock('../../src/services/api.js', () => ({
  getAgentKey: (...args: unknown[]) => mockGetAgentKey(...args),
  updateAgent: (...args: unknown[]) => mockUpdateAgent(...args),
}));

const mockToast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('../../src/services/toast-store.js', () => ({ toast: mockToast }));

const mockSetAgentPlatform = vi.fn();
vi.mock('../../src/services/agent-platform-store.js', () => ({
  setAgentPlatform: (...args: unknown[]) => mockSetAgentPlatform(...args),
}));

vi.mock('../../src/components/CopyButton.jsx', () => ({
  default: (props: { text: string }) => <button data-testid="copy" data-text={props.text} />,
}));

vi.mock('../../src/components/SetupStepAddProvider.jsx', () => ({
  default: (props: any) => (
    <div
      data-testid="platform-steps"
      data-platform={props.platform ?? ''}
      data-key={props.apiKey ?? ''}
      data-prefix={props.keyPrefix ?? ''}
      data-base-url={props.baseUrl}
      data-hide={String(!!props.hideFullKey)}
      data-agent={props.agentName}
    />
  ),
}));

const writeText = vi.fn();
vi.stubGlobal('navigator', { clipboard: { writeText } });

import ConnectPlatformBlock from '../../src/components/ConnectPlatformBlock';

const BASE = `${window.location.origin}/v1`;
// The platform picker is the app's custom Select: a trigger button and a listbox.
const trigger = () =>
  screen.getByRole('button', { name: 'Platform (optional)' }) as HTMLButtonElement;
const valueOfLabel = (label: string): string =>
  AGENT_PLATFORMS.find((p) => PLATFORM_LABELS[p] === label) ?? '';
const openOptions = () => {
  fireEvent.click(trigger());
  const options = screen.getAllByRole('option').map((o) => ({
    value: valueOfLabel(o.textContent!.trim()),
    textContent: o.textContent!.trim(),
  }));
  fireEvent.click(trigger());
  return options;
};
const select = () => ({
  get value() {
    return valueOfLabel(trigger().textContent!.trim());
  },
  get disabled() {
    return trigger().disabled;
  },
  get options() {
    return openOptions();
  },
});
const pick = (value: string) => {
  fireEvent.click(trigger());
  const label = value
    ? (PLATFORM_LABELS[value as keyof typeof PLATFORM_LABELS] ?? value)
    : 'Pick a platform';
  fireEvent.click(screen.getByRole('option', { name: label }));
};

describe('ConnectPlatformBlock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    writeText.mockResolvedValue(undefined);
    mockUpdateAgent.mockResolvedValue({});
    mockGetAgentKey.mockResolvedValue({ keyPrefix: 'mnfst_read_s', apiKey: 'mnfst_read_secret' });
  });

  it('shows the proxy address and the secret it was given, with the sentence', () => {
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
    const copy = screen.getByText('Copy instructions for my agent') as HTMLButtonElement;
    expect(copy.disabled).toBe(true);
  });

  it('shows dots when the secret cannot be read', async () => {
    mockGetAgentKey.mockRejectedValue(new Error('nope'));
    render(() => <ConnectPlatformBlock agentName="default" platform="openclaw" />);
    await vi.waitFor(() =>
      expect(screen.getByTestId('connect-platform-secret').textContent).toBe('...'),
    );
    expect(screen.getByTestId('platform-steps').getAttribute('data-prefix')).toBe('');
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

  it('copies instructions for the agent, with the picked platform', async () => {
    render(() => <ConnectPlatformBlock agentName="bot" apiKey="mnfst_given" platform="openclaw" />);
    fireEvent.click(screen.getByText('Copy instructions for my agent'));
    await vi.waitFor(() => expect(mockToast.success).toHaveBeenCalledWith('Instructions copied'));
    const text = writeText.mock.calls[0]![0] as string;
    expect(text).toContain(`Base URL: ${BASE}`);
    expect(text).toContain('API key: mnfst_given');
    expect(text).toContain('For OpenClaw:');
  });

  it('says so when the clipboard refuses', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    render(() => <ConnectPlatformBlock agentName="bot" apiKey="mnfst_given" platform={null} />);
    fireEvent.click(screen.getByText('Copy instructions for my agent'));
    await vi.waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith('Could not copy the instructions'),
    );
  });

  it('does nothing on copy without a secret', () => {
    render(() => <ConnectPlatformBlock agentName="bot" apiKey={null} platform={null} />);
    const copy = screen.getByText('Copy instructions for my agent') as HTMLButtonElement;
    copy.disabled = false;
    fireEvent.click(copy);
    expect(writeText).not.toHaveBeenCalled();
  });
});
