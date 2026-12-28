import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';

vi.mock('manifest-shared', () => ({
  AGENT_CATEGORIES: ['personal', 'automation', 'app', 'coding'],
  CATEGORY_LABELS: {
    personal: 'AI agent',
    automation: 'Automation',
    app: 'App AI SDK',
    coding: 'Coding Assistant',
  },
  PLATFORM_LABELS: {
    openclaw: 'OpenClaw',
    hermes: 'Hermes Agent',
    n8n: 'n8n',
    'openai-sdk': 'OpenAI SDK',
    'vercel-ai-sdk': 'Vercel AI SDK',
    langchain: 'LangChain',
    curl: 'cURL',
    'claude-code': 'Claude Code',
    opencode: 'OpenCode',
    codex: 'Codex',
    other: 'Other',
  },
  PLATFORMS_BY_CATEGORY: {
    personal: ['openclaw', 'hermes', 'other'],
    automation: ['n8n', 'other'],
    app: ['openai-sdk', 'vercel-ai-sdk', 'langchain', 'other'],
    coding: ['claude-code', 'opencode', 'codex', 'other'],
  },
  PLATFORM_ICONS: {
    openclaw: '/icons/openclaw.png',
    hermes: '/icons/hermes.png',
    n8n: '/icons/n8n.svg',
    'openai-sdk': '/icons/providers/openai.svg',
    'vercel-ai-sdk': '/icons/vercel.svg',
    langchain: '/icons/langchain.svg',
    'claude-code': '/icons/providers/claude-code.svg',
    opencode: '/icons/providers/opencode.svg',
    codex: '/icons/providers/codex.svg',
  },
}));

import AgentTypeSelect from '../../src/components/AgentTypeSelect';

describe('AgentTypeSelect', () => {
  const defaultProps = {
    category: 'personal' as string | null,
    platform: 'openclaw' as string | null,
    onCategoryChange: vi.fn(),
    onPlatformChange: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders trigger button with caret', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    const trigger = container.querySelector('.agent-type-select__trigger');
    expect(trigger).not.toBeNull();
    expect(trigger!.querySelector('.agent-type-select__caret')).not.toBeNull();
  });

  it('shows selected platform icon in trigger', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    const icon = container.querySelector('.agent-type-select__trigger-icon');
    expect(icon).not.toBeNull();
    expect(icon!.getAttribute('src')).toBe('/icons/openclaw.png');
  });

  it('does not show dropdown by default', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    expect(container.querySelector('.agent-type-select__dropdown')).toBeNull();
  });

  it('opens dropdown on trigger click', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    fireEvent.click(container.querySelector('.agent-type-select__trigger')!);
    expect(container.querySelector('.agent-type-select__dropdown')).not.toBeNull();
  });

  it('marks selected option', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    fireEvent.click(container.querySelector('.agent-type-select__trigger')!);
    const selected = container.querySelectorAll('.agent-type-select__option--selected');
    expect(selected).toHaveLength(1);
    expect(selected[0].textContent).toContain('OpenClaw');
  });

  it('calls onCategoryChange and onPlatformChange on option click', () => {
    const onCategoryChange = vi.fn();
    const onPlatformChange = vi.fn();
    const { container } = render(() => (
      <AgentTypeSelect
        {...defaultProps}
        onCategoryChange={onCategoryChange}
        onPlatformChange={onPlatformChange}
      />
    ));
    fireEvent.click(container.querySelector('.agent-type-select__trigger')!);
    const options = container.querySelectorAll('.agent-type-select__option');
    // Click "Hermes Agent" (index 1, personal category)
    fireEvent.click(options[1]);
    expect(onCategoryChange).toHaveBeenCalledWith('personal');
    expect(onPlatformChange).toHaveBeenCalledWith('hermes');
  });

  it('calls with app category when app platform selected', () => {
    const onCategoryChange = vi.fn();
    const onPlatformChange = vi.fn();
    const { container } = render(() => (
      <AgentTypeSelect
        {...defaultProps}
        onCategoryChange={onCategoryChange}
        onPlatformChange={onPlatformChange}
      />
    ));
    fireEvent.click(container.querySelector('.agent-type-select__trigger')!);
    const options = container.querySelectorAll('.agent-type-select__option');
    // Click "OpenAI SDK" (index 5, app category: after personal[3] + automation[2])
    fireEvent.click(options[5]);
    expect(onCategoryChange).toHaveBeenCalledWith('app');
    expect(onPlatformChange).toHaveBeenCalledWith('openai-sdk');
  });

  it('closes dropdown after selection', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    fireEvent.click(container.querySelector('.agent-type-select__trigger')!);
    expect(container.querySelector('.agent-type-select__dropdown')).not.toBeNull();
    const options = container.querySelectorAll('.agent-type-select__option');
    fireEvent.click(options[0]);
    expect(container.querySelector('.agent-type-select__dropdown')).toBeNull();
  });

  it('closes dropdown on Escape key', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    fireEvent.click(container.querySelector('.agent-type-select__trigger')!);
    expect(container.querySelector('.agent-type-select__dropdown')).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(container.querySelector('.agent-type-select__dropdown')).toBeNull();
  });

  it('tells its holder when the menu opens and closes, once per change', () => {
    const onOpenChange = vi.fn();
    const { container } = render(() => (
      <AgentTypeSelect {...defaultProps} onOpenChange={onOpenChange} />
    ));
    fireEvent.click(container.querySelector('.agent-type-select__trigger')!);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(document.body);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    fireEvent.click(document.body);
    expect(onOpenChange).toHaveBeenCalledTimes(2);
  });

  it('reports the menu closed when it unmounts open, so the dialog gets Escape back', () => {
    const onOpenChange = vi.fn();
    const { container, unmount } = render(() => (
      <AgentTypeSelect {...defaultProps} onOpenChange={onOpenChange} />
    ));
    fireEvent.click(container.querySelector('.agent-type-select__trigger')!);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    unmount();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('reports nothing when it unmounts closed', () => {
    const onOpenChange = vi.fn();
    const { unmount } = render(() => (
      <AgentTypeSelect {...defaultProps} onOpenChange={onOpenChange} />
    ));
    unmount();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('claims an Escape that closes the menu, and ignores one while it is closed', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    const idle = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    document.dispatchEvent(idle);
    expect(idle.defaultPrevented).toBe(false);
    fireEvent.click(container.querySelector('.agent-type-select__trigger')!);
    const closing = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    document.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);
    expect(container.querySelector('.agent-type-select__dropdown')).toBeNull();
  });

  it('puts the given id on its trigger, so a label can name it', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} id="picker" />);
    expect(container.querySelector('#picker')).toBe(
      container.querySelector('.agent-type-select__trigger'),
    );
  });

  it('closes dropdown on click outside', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    fireEvent.click(container.querySelector('.agent-type-select__trigger')!);
    expect(container.querySelector('.agent-type-select__dropdown')).not.toBeNull();
    fireEvent.click(document.body);
    expect(container.querySelector('.agent-type-select__dropdown')).toBeNull();
  });

  it('disables trigger when disabled prop is true', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} disabled={true} />);
    const trigger = container.querySelector('.agent-type-select__trigger') as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
  });

  it('shows other-agent.svg for personal other', () => {
    const { container } = render(() => (
      <AgentTypeSelect {...defaultProps} category="personal" platform="other" />
    ));
    const icon = container.querySelector('.agent-type-select__trigger-icon');
    expect(icon!.getAttribute('src')).toBe('/icons/other-agent.svg');
  });

  it('shows other.svg for app other', () => {
    const { container } = render(() => (
      <AgentTypeSelect {...defaultProps} category="app" platform="other" />
    ));
    const icon = container.querySelector('.agent-type-select__trigger-icon');
    expect(icon!.getAttribute('src')).toBe('/icons/other.svg');
  });

  it('shows other.svg for automation other', () => {
    const { container } = render(() => (
      <AgentTypeSelect {...defaultProps} category="automation" platform="other" />
    ));
    const icon = container.querySelector('.agent-type-select__trigger-icon');
    expect(icon!.getAttribute('src')).toBe('/icons/other.svg');
  });

  it('shows other.svg for coding other (not the personal-agent variant)', () => {
    const { container } = render(() => (
      <AgentTypeSelect {...defaultProps} category="coding" platform="other" />
    ));
    const icon = container.querySelector('.agent-type-select__trigger-icon');
    expect(icon!.getAttribute('src')).toBe('/icons/other.svg');
  });

  it('uses the personal-agent icon only for personal/Other (automation + app + coding share other.svg)', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    fireEvent.click(container.querySelector('.agent-type-select__trigger')!);
    const options = container.querySelectorAll('.agent-type-select__option');
    const personalOther = options[2].querySelector('.agent-type-select__option-icon');
    const automationOther = options[4].querySelector('.agent-type-select__option-icon');
    const appOther = options[8].querySelector('.agent-type-select__option-icon');
    const codingOther = options[12].querySelector('.agent-type-select__option-icon');
    expect(personalOther!.getAttribute('src')).toBe('/icons/other-agent.svg');
    expect(automationOther!.getAttribute('src')).toBe('/icons/other.svg');
    expect(appOther!.getAttribute('src')).toBe('/icons/other.svg');
    expect(codingOther!.getAttribute('src')).toBe('/icons/other.svg');
  });

  it('sets aria-expanded on trigger', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    const trigger = container.querySelector('.agent-type-select__trigger')!;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('sets aria-haspopup on trigger', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    const trigger = container.querySelector('.agent-type-select__trigger')!;
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
  });

  it('sets role listbox on dropdown', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    fireEvent.click(container.querySelector('.agent-type-select__trigger')!);
    const dropdown = container.querySelector('.agent-type-select__dropdown');
    expect(dropdown!.getAttribute('role')).toBe('listbox');
  });

  it('toggles dropdown on repeated trigger clicks', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    const trigger = container.querySelector('.agent-type-select__trigger')!;
    fireEvent.click(trigger);
    expect(container.querySelector('.agent-type-select__dropdown')).not.toBeNull();
    fireEvent.click(trigger);
    expect(container.querySelector('.agent-type-select__dropdown')).toBeNull();
  });

  it('applies open class to trigger when dropdown is open', () => {
    const { container } = render(() => <AgentTypeSelect {...defaultProps} />);
    const trigger = container.querySelector('.agent-type-select__trigger')!;
    expect(trigger.classList.contains('agent-type-select__trigger--open')).toBe(false);
    fireEvent.click(trigger);
    expect(trigger.classList.contains('agent-type-select__trigger--open')).toBe(true);
  });

  it('shows fallback icon when no category/platform selected', () => {
    const { container } = render(() => (
      <AgentTypeSelect {...defaultProps} category={null} platform={null} />
    ));
    const icon = container.querySelector('.agent-type-select__trigger-icon');
    expect(icon).not.toBeNull();
    expect(icon!.getAttribute('src')).toBe('/icons/other.svg');
  });

  it("aria-label says 'Select' when no platform is selected, otherwise the platform label", () => {
    const { container: blankContainer } = render(() => (
      <AgentTypeSelect {...defaultProps} category={null} platform={null} />
    ));
    expect(
      blankContainer.querySelector('.agent-type-select__trigger')!.getAttribute('aria-label'),
    ).toBe('Platform: Select');

    const { container: pickedContainer } = render(() => (
      <AgentTypeSelect {...defaultProps} category="coding" platform="claude-code" />
    ));
    expect(
      pickedContainer.querySelector('.agent-type-select__trigger')!.getAttribute('aria-label'),
    ).toBe('Platform: Claude Code');
  });
});
