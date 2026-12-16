import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import ToolComboBox, {
  TOOL_GROUPS,
  resolveTool,
  toolIcon,
  toolMatches,
} from '../../src/components/ToolComboBox';

const renderBox = (initial = '', extra: { disabled?: boolean; errorMessage?: string } = {}) => {
  const onInput = vi.fn();
  const onBlur = vi.fn();
  // A dialog around the field: Escape on it would close the dialog.
  const onDialogKeyDown = vi.fn();
  const [value, setValue] = createSignal(initial);
  const result = render(() => (
    <div onKeyDown={(e) => onDialogKeyDown(e.key)}>
      <ToolComboBox
        id="tool"
        ariaLabel="Label value"
        value={value()}
        onInput={(v) => {
          onInput(v);
          setValue(v);
        }}
        onBlur={onBlur}
        invalid={!!extra.errorMessage}
        errorMessage={extra.errorMessage}
        disabled={extra.disabled}
      />
    </div>
  ));
  const input = result.container.querySelector('input') as HTMLInputElement;
  const options = () =>
    Array.from(result.container.querySelectorAll('[role="option"]')).map((el) => el.textContent);
  const active = () =>
    result.container.querySelector('.agent-type-select__option--active')?.textContent ?? null;
  const groups = () =>
    Array.from(result.container.querySelectorAll('.agent-type-select__group-label')).map(
      (el) => el.textContent,
    );
  const listbox = () => result.container.querySelector('[role="listbox"]');
  return {
    ...result,
    input,
    options,
    active,
    groups,
    listbox,
    onInput,
    onBlur,
    onDialogKeyDown,
    value,
  };
};

describe('tool helpers', () => {
  it('groups every known tool by category, with Other once at the end', () => {
    expect(TOOL_GROUPS.map((g) => g.label)).toEqual([
      'AI agent',
      'Automation',
      'App AI SDK',
      'Coding Assistant',
      null,
    ]);
    expect(TOOL_GROUPS[2]!.platforms).toContain('curl');
    expect(TOOL_GROUPS.flatMap((g) => g.platforms).filter((p) => p === 'other')).toEqual(['other']);
  });

  it('resolves a typed id or display name to the id, any case, and keeps other text', () => {
    expect(resolveTool('Claude Code')).toBe('claude-code');
    expect(resolveTool(' CODEX ')).toBe('codex');
    expect(resolveTool('cursor')).toBe('cursor');
  });

  it('matches on the display name and the id', () => {
    expect(toolMatches('claude-code', 'claude c')).toBe(true);
    expect(toolMatches('claude-code', 'e-co')).toBe(true);
    expect(toolMatches('claude-code', 'hermes')).toBe(false);
  });

  it('answers the icon of a tool, none for cURL', () => {
    expect(toolIcon('codex')).toBe('/icons/providers/codex.svg');
    expect(toolIcon('curl')).toBeUndefined();
  });
});

describe('ToolComboBox', () => {
  afterEach(() => vi.useRealTimers());

  it('opens the full grouped list on a click, with each tool icon and name', () => {
    const { input, options, groups, listbox, container } = renderBox();
    expect(listbox()).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(input);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(options()).toHaveLength(14);
    expect(options()[0]).toBe('OpenClaw');
    expect(options().at(-1)).toBe('Other');
    expect(groups()).toEqual(['AI agent', 'Automation', 'App AI SDK', 'Coding Assistant']);
    const claude = Array.from(container.querySelectorAll('[role="option"]')).find(
      (el) => el.textContent === 'Claude Code',
    )!;
    expect(claude.querySelector('img')!.getAttribute('src')).toBe(
      '/icons/providers/claude-code.svg',
    );
    // A second click on the open field keeps it open.
    fireEvent.click(input);
    expect(listbox()).not.toBeNull();
  });

  it('opens and closes from its chevron', () => {
    const { container, listbox, input } = renderBox();
    const chevron = container.querySelector('button[aria-label="Show tools"]')!;
    fireEvent.mouseDown(chevron);
    expect(listbox()).not.toBeNull();
    expect(document.activeElement).toBe(input);
    fireEvent.mouseDown(chevron);
    expect(listbox()).toBeNull();
  });

  it('opens on the first keystroke and filters on the name and the id, any case', () => {
    const { input, options, active, onInput, groups } = renderBox();
    fireEvent.input(input, { target: { value: 'CL' } });
    expect(options()).toEqual(['OpenClaw', 'Claude Code', 'Use "CL"']);
    expect(active()).toBe('OpenClaw');
    expect(onInput).toHaveBeenLastCalledWith('CL');
    fireEvent.input(input, { target: { value: 'e-co' } });
    expect(options()).toEqual(['Claude Code', 'Use "e-co"']);
    expect(groups()).toEqual(['Coding Assistant']);
  });

  it('picks with ArrowDown, ArrowUp and Enter, and that Enter stays in the field', () => {
    const { input, active, onInput, listbox, onDialogKeyDown } = renderBox();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(listbox()).not.toBeNull();
    expect(active()).toBeNull();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(active()).toBe('Hermes Agent');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(active()).toBe('OpenClaw');
    expect(input.getAttribute('aria-activedescendant')).toBe('tool-list-0');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(onInput).toHaveBeenLastCalledWith('openclaw');
    expect(listbox()).toBeNull();
    expect(input.value).toBe('OpenClaw');
    expect(onDialogKeyDown).toHaveBeenCalledWith('Enter');
  });

  it('picks the first match of a typed text with Enter', () => {
    const { input, onInput } = renderBox();
    fireEvent.input(input, { target: { value: 'claude' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onInput).toHaveBeenLastCalledWith('claude-code');
    expect(input.value).toBe('Claude Code');
  });

  it('keeps a text that names no tool, through the Use row or as typed', () => {
    const { input, options, active, onInput, container, listbox } = renderBox();
    fireEvent.input(input, { target: { value: 'my tool ' } });
    expect(options()).toEqual(['Use "my tool"']);
    expect(active()).toBeNull();
    // An Enter with nothing highlighted is the dialog's: it is not prevented.
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);
    expect(onInput).toHaveBeenLastCalledWith('my tool ');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(active()).toBe('Use "my tool"');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onInput).toHaveBeenLastCalledWith('my tool');
    expect(listbox()).toBeNull();
    fireEvent.input(input, { target: { value: 'zz' } });
    const use = container.querySelector('.tool-combo__free')!;
    fireEvent.mouseEnter(use);
    expect(active()).toBe('Use "zz"');
    fireEvent.mouseDown(use);
    expect(onInput).toHaveBeenLastCalledWith('zz');
  });

  it('offers no Use row for a text that spells a tool', () => {
    const { input, options, onInput } = renderBox();
    fireEvent.input(input, { target: { value: 'codex' } });
    expect(options()).toEqual(['Codex']);
    expect(onInput).toHaveBeenLastCalledWith('codex');
  });

  it('closes the list on Escape without closing the dialog, then lets Escape through', () => {
    const { input, listbox, onDialogKeyDown } = renderBox();
    fireEvent.click(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(listbox()).toBeNull();
    expect(onDialogKeyDown).not.toHaveBeenCalledWith('Escape');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onDialogKeyDown).toHaveBeenCalledWith('Escape');
  });

  it('picks with the mouse and marks the stored tool as selected', () => {
    const { input, container, onInput, active } = renderBox('hermes');
    expect(input.value).toBe('Hermes Agent');
    expect(container.querySelector('.tool-combo__icon')!.getAttribute('src')).toBe(
      '/icons/hermes.svg',
    );
    expect(input.classList.contains('tool-combo__input--icon')).toBe(true);
    fireEvent.click(input);
    expect(active()).toBe('Hermes Agent');
    expect(container.querySelector('.agent-type-select__option--selected')!.textContent).toBe(
      'Hermes Agent',
    );
    const n8n = Array.from(container.querySelectorAll('[role="option"]')).find(
      (el) => el.textContent === 'n8n',
    )!;
    fireEvent.mouseEnter(n8n);
    expect(active()).toBe('n8n');
    fireEvent.mouseDown(n8n);
    expect(onInput).toHaveBeenLastCalledWith('n8n');
  });

  it('shows free text as it is stored, and a tool without an icon without one', () => {
    const free = renderBox('cursor');
    expect(free.input.value).toBe('cursor');
    expect(free.container.querySelector('.tool-combo__icon')).toBeNull();
    free.unmount();
    const curl = renderBox('curl');
    expect(curl.input.value).toBe('cURL');
    expect(curl.container.querySelector('.tool-combo__icon')).toBeNull();
    expect(curl.input.classList.contains('tool-combo__input--icon')).toBe(false);
  });

  it('closes after the field loses focus and reports the blur', () => {
    vi.useFakeTimers();
    const { input, listbox, onBlur } = renderBox();
    fireEvent.input(input, { target: { value: 'Codex' } });
    fireEvent.blur(input);
    expect(onBlur).toHaveBeenCalled();
    expect(input.value).toBe('Codex');
    vi.advanceTimersByTime(150);
    expect(listbox()).toBeNull();
  });

  it('shows its error and can be disabled', () => {
    const { container, input } = renderBox('', { disabled: true, errorMessage: 'Bad value.' });
    expect(input.disabled).toBe(true);
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('Bad value.');
    expect(container.querySelector('.header-combo--invalid')).not.toBeNull();
  });
});
