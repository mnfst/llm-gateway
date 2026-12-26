import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { AGENT_PLATFORMS, PLATFORM_LABELS, categoryForPlatform } from 'manifest-shared';

const mockUpdateAgent = vi.fn();
const mockSetAgentPlatform = vi.fn();
const mockToast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('../../src/services/api.js', () => ({
  updateAgent: (...args: unknown[]) => mockUpdateAgent(...args),
}));
vi.mock('../../src/services/agent-platform-store.js', () => ({
  setAgentPlatform: (...args: unknown[]) => mockSetAgentPlatform(...args),
}));
vi.mock('../../src/services/toast-store.js', () => ({ toast: mockToast }));

import PlatformTagRow, { isPlatform } from '../../src/components/PlatformTagRow';

// The value is the app's custom Select: a trigger button and a listbox.
const trigger = () => screen.getByRole('button', { name: /^Platform:/ }) as HTMLButtonElement;
const optionLabels = () => {
  fireEvent.click(trigger());
  const labels = screen.getAllByRole('option').map((o) => o.textContent!.trim());
  fireEvent.click(trigger());
  return labels;
};
const pick = (label: string) => {
  fireEvent.click(trigger());
  fireEvent.click(screen.getByRole('option', { name: label }));
};

describe('PlatformTagRow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdateAgent.mockResolvedValue({});
  });

  it('reads like a tag: the fixed name "platform" and a select for the value', () => {
    const { container } = render(() => <PlatformTagRow agentName="k" platform="openclaw" />);
    const name = screen.getByLabelText('Tag name (fixed)') as HTMLInputElement;
    expect(name.value).toBe('platform');
    expect(name.readOnly).toBe(true);
    expect(container.querySelector('.tag-editor__row')).not.toBeNull();
    expect(trigger().textContent).toContain(PLATFORM_LABELS.openclaw);
  });

  it('lists every platform with its logo, and "Pick a platform" only before one is saved', () => {
    const first = render(() => <PlatformTagRow agentName="k" platform={null} />);
    expect(optionLabels()).toEqual([
      'Pick a platform',
      ...AGENT_PLATFORMS.map((p) => PLATFORM_LABELS[p]),
    ]);
    fireEvent.click(trigger());
    const openclaw = screen.getByRole('option', { name: PLATFORM_LABELS.openclaw });
    expect(openclaw.querySelector('img.platform-icon')).not.toBeNull();
    first.unmount();
    render(() => <PlatformTagRow agentName="k" platform="openclaw" />);
    expect(optionLabels()).toEqual(AGENT_PLATFORMS.map((p) => PLATFORM_LABELS[p]));
  });

  it('treats an unknown saved platform as none', () => {
    render(() => <PlatformTagRow agentName="k" platform="retired-tool" />);
    expect(trigger().textContent).toContain('Pick a platform');
    expect(isPlatform('retired-tool')).toBe(false);
    expect(isPlatform(null)).toBe(false);
    expect(isPlatform('openclaw')).toBe(true);
  });

  it('saves a picked platform at once, with its category', async () => {
    const onSaved = vi.fn();
    render(() => <PlatformTagRow agentName="default" platform={null} onSaved={onSaved} />);
    pick('Claude Code');
    // The pick shows while its save is in flight.
    expect(trigger().textContent).toContain('Claude Code');
    expect(trigger().disabled).toBe(true);
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith('claude-code'));
    expect(mockUpdateAgent).toHaveBeenCalledWith('default', {
      agent_platform: 'claude-code',
      agent_category: 'coding',
    });
    expect(mockSetAgentPlatform).toHaveBeenCalledWith('claude-code', 'coding');
    expect(mockToast.success).toHaveBeenCalledWith("Claude Code saved as this key's platform");
    // The platform is the key's own field: no tag is written.
    expect(mockUpdateAgent.mock.calls[0]![1]).not.toHaveProperty('tags');
    await vi.waitFor(() => expect(trigger().disabled).toBe(false));
  });

  it('replaces the platform of a key that has one', async () => {
    const [platform, setPlatform] = createSignal<string | null>('openclaw');
    render(() => <PlatformTagRow agentName="bot" platform={platform()} onSaved={setPlatform} />);
    pick('Hermes Agent');
    await vi.waitFor(() =>
      expect(mockUpdateAgent).toHaveBeenCalledWith('bot', {
        agent_platform: 'hermes',
        agent_category: 'personal',
      }),
    );
    await vi.waitFor(() => expect(trigger().disabled).toBe(false));
    expect(trigger().textContent).toContain('Hermes Agent');
  });

  it('saves without a category when none matches', async () => {
    render(() => <PlatformTagRow agentName="default" platform={null} />);
    pick(PLATFORM_LABELS.curl);
    await vi.waitFor(() => expect(mockUpdateAgent).toHaveBeenCalled());
    const category = categoryForPlatform('curl');
    expect(mockUpdateAgent).toHaveBeenCalledWith('default', {
      agent_platform: 'curl',
      ...(category ? { agent_category: category } : {}),
    });
  });

  it('saves nothing for "Pick a platform" or for the platform already saved', () => {
    const first = render(() => <PlatformTagRow agentName="default" platform={null} />);
    pick('Pick a platform');
    first.unmount();
    render(() => <PlatformTagRow agentName="default" platform="openclaw" />);
    pick(PLATFORM_LABELS.openclaw);
    expect(mockUpdateAgent).not.toHaveBeenCalled();
  });

  it('shows the saved platform again when saving fails', async () => {
    mockUpdateAgent.mockRejectedValue(new Error('down'));
    const onSaved = vi.fn();
    render(() => <PlatformTagRow agentName="default" platform={null} onSaved={onSaved} />);
    pick('OpenClaw');
    await vi.waitFor(() => expect(mockUpdateAgent).toHaveBeenCalled());
    await vi.waitFor(() => expect(trigger().disabled).toBe(false));
    expect(onSaved).not.toHaveBeenCalled();
    expect(mockSetAgentPlatform).not.toHaveBeenCalled();
    expect(trigger().textContent).toContain('Pick a platform');
  });

  it('is disabled while its section saves', () => {
    render(() => <PlatformTagRow agentName="k" platform="openclaw" disabled />);
    expect(trigger().disabled).toBe(true);
  });
});
