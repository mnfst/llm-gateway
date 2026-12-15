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
      data-testid="tool-steps"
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

import ConnectToolBlock from '../../src/components/ConnectToolBlock';

const BASE = `${window.location.origin}/v1`;
const select = () => screen.getByLabelText('Tool (optional)') as HTMLSelectElement;
const pick = (value: string) => fireEvent.change(select(), { target: { value } });

describe('ConnectToolBlock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    writeText.mockResolvedValue(undefined);
    mockUpdateAgent.mockResolvedValue({});
    mockGetAgentKey.mockResolvedValue({ keyPrefix: 'mnfst_read_s', apiKey: 'mnfst_read_secret' });
  });

  it('shows the proxy address and the secret it was given, with the sentence', () => {
    const { container } = render(() => (
      <ConnectToolBlock agentName="default" apiKey="mnfst_given" platform={null} />
    ));
    expect(screen.getByRole('heading', { name: 'Connect a tool' })).toBeDefined();
    expect(container.textContent).toContain(
      'Any OpenAI-compatible tool works with these two values.',
    );
    expect(container.textContent).toContain(BASE);
    expect(screen.getByTestId('connect-tool-secret').textContent).toBe('mnfst_given');
    const copies = screen.getAllByTestId('copy').map((b) => b.getAttribute('data-text'));
    expect(copies).toEqual([BASE, 'mnfst_given']);
    expect(mockGetAgentKey).not.toHaveBeenCalled();
    expect(screen.queryByTestId('tool-steps')).toBeNull();
  });

  it('lists every platform of AGENT_PLATFORMS, none picked for a key without a tool', () => {
    render(() => <ConnectToolBlock agentName="default" apiKey="k" platform={null} />);
    const options = Array.from(select().options).map((o) => o.value);
    expect(options).toEqual(['', ...AGENT_PLATFORMS]);
    expect(select().value).toBe('');
    expect(select().options[1]!.textContent).toBe(PLATFORM_LABELS[AGENT_PLATFORMS[0]]);
  });

  it('reads the secret itself when the page has none, and shows it shortened when asked', async () => {
    render(() => <ConnectToolBlock agentName="my key" platform={null} hideSecret />);
    await vi.waitFor(() =>
      expect(screen.getByTestId('connect-tool-secret').textContent).toBe('mnfst_read_s...'),
    );
    expect(mockGetAgentKey).toHaveBeenCalledWith('my key');
    expect(screen.getAllByTestId('copy')[1]!.getAttribute('data-text')).toBe('mnfst_read_secret');
  });

  it('shows the prefix when only the prefix is readable, and nothing to copy', async () => {
    mockGetAgentKey.mockResolvedValue({ keyPrefix: 'mnfst_abc' });
    render(() => <ConnectToolBlock agentName="default" platform={null} />);
    await vi.waitFor(() =>
      expect(screen.getByTestId('connect-tool-secret').textContent).toBe('mnfst_abc...'),
    );
    expect(screen.getAllByTestId('copy')).toHaveLength(1);
    const copy = screen.getByText('Copy instructions for my agent') as HTMLButtonElement;
    expect(copy.disabled).toBe(true);
  });

  it('shows dots when the secret cannot be read', async () => {
    mockGetAgentKey.mockRejectedValue(new Error('nope'));
    render(() => <ConnectToolBlock agentName="default" platform="openclaw" />);
    await vi.waitFor(() =>
      expect(screen.getByTestId('connect-tool-secret').textContent).toBe('...'),
    );
    expect(screen.getByTestId('tool-steps').getAttribute('data-prefix')).toBe('');
  });

  it("shows the saved tool's steps with both values filled in", () => {
    render(() => (
      <ConnectToolBlock agentName="coder" apiKey="mnfst_given" platform="claude-code" hideSecret />
    ));
    expect(select().value).toBe('claude-code');
    const steps = screen.getByTestId('tool-steps');
    expect(steps.getAttribute('data-platform')).toBe('claude-code');
    expect(steps.getAttribute('data-key')).toBe('mnfst_given');
    expect(steps.getAttribute('data-base-url')).toBe(BASE);
    expect(steps.getAttribute('data-hide')).toBe('true');
    expect(steps.getAttribute('data-agent')).toBe('coder');
    expect(steps.getAttribute('data-prefix')).toBe('mnfst_given');
  });

  it('treats an unknown saved platform as no tool', () => {
    render(() => <ConnectToolBlock agentName="default" apiKey="k" platform="retired-tool" />);
    expect(select().value).toBe('');
    expect(screen.queryByTestId('tool-steps')).toBeNull();
  });

  it('saves a picked tool on a key that has none, with its category', async () => {
    const onToolSaved = vi.fn();
    render(() => (
      <ConnectToolBlock agentName="default" apiKey="k" platform={null} onToolSaved={onToolSaved} />
    ));
    pick('claude-code');
    expect(screen.getByTestId('tool-steps').getAttribute('data-platform')).toBe('claude-code');
    await vi.waitFor(() => expect(onToolSaved).toHaveBeenCalledWith('claude-code'));
    expect(mockUpdateAgent).toHaveBeenCalledWith('default', {
      agent_platform: 'claude-code',
      agent_category: 'coding',
    });
    expect(mockSetAgentPlatform).toHaveBeenCalledWith('claude-code', 'coding');
    expect(mockToast.success).toHaveBeenCalledWith("Claude Code saved as this key's tool");
  });

  it('repeats the notice of a key too full for its tool label (LEAD-D22)', async () => {
    const notice = 'The key already holds 10 labels, so it does not get the label tool: hermes.';
    mockUpdateAgent.mockResolvedValue({ agent_platform: 'hermes', notice });
    const onToolSaved = vi.fn();
    render(() => (
      <ConnectToolBlock agentName="default" apiKey="k" platform={null} onToolSaved={onToolSaved} />
    ));
    pick('hermes');
    await vi.waitFor(() => expect(onToolSaved).toHaveBeenCalledWith('hermes'));
    expect(mockToast.success).toHaveBeenCalledWith("Hermes Agent saved as this key's tool");
    expect(mockToast.warning).toHaveBeenCalledWith(notice);
  });

  it('keeps the key as it was when saving fails', async () => {
    mockUpdateAgent.mockRejectedValue(new Error('down'));
    const onToolSaved = vi.fn();
    render(() => (
      <ConnectToolBlock agentName="default" apiKey="k" platform={null} onToolSaved={onToolSaved} />
    ));
    pick('openclaw');
    await vi.waitFor(() => expect(mockUpdateAgent).toHaveBeenCalled());
    await vi.waitFor(() => expect(select().disabled).toBe(false));
    expect(onToolSaved).not.toHaveBeenCalled();
    expect(mockSetAgentPlatform).not.toHaveBeenCalled();
  });

  it('saves without a category when none matches, and saves nothing for "Pick a tool"', async () => {
    const { categoryForPlatform } = await import('manifest-shared');
    render(() => <ConnectToolBlock agentName="default" apiKey="k" platform={null} />);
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

  it('offers to switch a key that already has another tool, and saves on request', async () => {
    const onToolSaved = vi.fn();
    render(() => (
      <ConnectToolBlock agentName="bot" apiKey="k" platform="openclaw" onToolSaved={onToolSaved} />
    ));
    pick('hermes');
    expect(mockUpdateAgent).not.toHaveBeenCalled();
    expect(screen.getByTestId('tool-steps').getAttribute('data-platform')).toBe('hermes');
    expect(document.body.textContent).toContain('This key is set up for OpenClaw.');
    fireEvent.click(screen.getByText('Use Hermes Agent instead'));
    await vi.waitFor(() => expect(onToolSaved).toHaveBeenCalledWith('hermes'));
    expect(mockUpdateAgent).toHaveBeenCalledWith('bot', {
      agent_platform: 'hermes',
      agent_category: 'personal',
    });
  });

  it('offers no switch when the saved tool is picked again', () => {
    render(() => <ConnectToolBlock agentName="bot" apiKey="k" platform="openclaw" />);
    pick('openclaw');
    expect(document.body.textContent).not.toContain('This key is set up for');
  });

  it('copies instructions for the agent, with the picked tool', async () => {
    render(() => <ConnectToolBlock agentName="bot" apiKey="mnfst_given" platform="openclaw" />);
    fireEvent.click(screen.getByText('Copy instructions for my agent'));
    await vi.waitFor(() => expect(mockToast.success).toHaveBeenCalledWith('Instructions copied'));
    const text = writeText.mock.calls[0]![0] as string;
    expect(text).toContain(`Base URL: ${BASE}`);
    expect(text).toContain('API key: mnfst_given');
    expect(text).toContain('For OpenClaw:');
  });

  it('says so when the clipboard refuses', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    render(() => <ConnectToolBlock agentName="bot" apiKey="mnfst_given" platform={null} />);
    fireEvent.click(screen.getByText('Copy instructions for my agent'));
    await vi.waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith('Could not copy the instructions'),
    );
  });

  it('does nothing on copy without a secret', () => {
    render(() => <ConnectToolBlock agentName="bot" apiKey={null} platform={null} />);
    const copy = screen.getByText('Copy instructions for my agent') as HTMLButtonElement;
    copy.disabled = false;
    fireEvent.click(copy);
    expect(writeText).not.toHaveBeenCalled();
  });
});
