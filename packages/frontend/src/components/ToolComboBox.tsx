import { createMemo, createSignal, For, Show, type Component } from 'solid-js';
import {
  AGENT_CATEGORIES,
  AGENT_PLATFORMS,
  CATEGORY_LABELS,
  PLATFORM_LABELS,
  categoryForPlatform,
  platformIcon,
  type AgentPlatform,
} from 'manifest-shared';

export interface ToolGroup {
  /** The category heading, or null for the trailing "Other" entry. */
  label: string | null;
  platforms: AgentPlatform[];
}

/**
 * Every known tool, grouped by category in AGENT_CATEGORIES order. Each tool
 * sits under the category categoryForPlatform gives it (cURL under App AI
 * SDK), and Other comes once, at the end, since every category lists it.
 */
export const TOOL_GROUPS: readonly ToolGroup[] = [
  ...AGENT_CATEGORIES.map((category) => ({
    label: CATEGORY_LABELS[category],
    platforms: AGENT_PLATFORMS.filter(
      (platform) => platform !== 'other' && categoryForPlatform(platform) === category,
    ),
  })),
  { label: null, platforms: ['other'] },
];

const isTool = (value: string): value is AgentPlatform =>
  (AGENT_PLATFORMS as readonly string[]).includes(value);

/** The icon of a tool, as the key list and the key page show it. */
export const toolIcon = (platform: AgentPlatform): string | undefined =>
  platformIcon(platform, null);

/**
 * The value a typed text stands for: the tool whose id or display name it
 * spells (any case), otherwise the text itself, kept as free text.
 */
export function resolveTool(text: string): string {
  const typed = text.trim().toLowerCase();
  const match = AGENT_PLATFORMS.find(
    (platform) => platform === typed || PLATFORM_LABELS[platform].toLowerCase() === typed,
  );
  return match ?? text;
}

/** Whether a tool matches what the user typed, on its display name or its id. */
export const toolMatches = (platform: AgentPlatform, query: string): boolean =>
  platform.includes(query) || PLATFORM_LABELS[platform].toLowerCase().includes(query);

interface Props {
  id?: string;
  /** The stored value: a platform id for a known tool, any text otherwise. */
  value: string;
  onInput: (value: string) => void;
  onBlur?: () => void;
  ariaLabel?: string;
  placeholder?: string;
  invalid?: boolean;
  errorMessage?: string;
  disabled?: boolean;
}

/**
 * The value of a tool: label (S9-D6). Clicking the field or its chevron lists
 * every known tool with its icon, grouped by category; typing filters the list
 * on the display name and the id. ArrowUp, ArrowDown and Enter pick, Escape
 * closes the list only. A text that names no tool stays allowed, through the
 * last row 'Use "<typed>"'. The field shows a known tool's display name and
 * icon, and stores its platform id.
 */
const ToolComboBox: Component<Props> = (props) => {
  const [open, setOpen] = createSignal(false);
  const [active, setActive] = createSignal(-1);
  // While the user types, the field shows the typed text and filters on it.
  const [editing, setEditing] = createSignal(false);
  const [text, setText] = createSignal('');
  let input: HTMLInputElement | undefined;

  const listId = () => `${props.id ?? 'tool-combo'}-list`;
  const optionId = (index: number) => `${listId()}-${index}`;
  const known = () => (isTool(props.value) ? props.value : null);
  const shown = () => {
    if (editing()) return text();
    const tool = known();
    return tool ? PLATFORM_LABELS[tool] : props.value;
  };
  const query = () => (editing() ? text().trim().toLowerCase() : '');

  const groups = createMemo(() =>
    TOOL_GROUPS.map((group) => ({
      ...group,
      platforms: group.platforms.filter((platform) => toolMatches(platform, query())),
    })).filter((group) => group.platforms.length > 0),
  );
  const flat = createMemo(() => groups().flatMap((group) => group.platforms));
  const freeText = () => {
    const typed = text().trim();
    return editing() && typed !== '' && !isTool(resolveTool(typed)) ? typed : null;
  };
  const itemCount = () => flat().length + (freeText() === null ? 0 : 1);

  const openList = () => {
    if (open()) return;
    setActive(known() ? flat().indexOf(known()!) : -1);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const choose = (value: string) => {
    props.onInput(value);
    setEditing(false);
    close();
  };
  const pickActive = () => {
    const index = active();
    if (index < flat().length) choose(flat()[index]!);
    else choose(freeText()!);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open()) return openList();
      setActive(Math.min(active() + 1, itemCount() - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(Math.max(active() - 1, 0));
    } else if (e.key === 'Enter' && open() && active() >= 0) {
      // This Enter picks a tool; it does not submit the dialog around the field.
      e.preventDefault();
      pickActive();
    } else if (e.key === 'Escape' && open()) {
      // Escape closes the list only, not the dialog around the field.
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  return (
    <div class="tool-combo" classList={{ 'header-combo--invalid': props.invalid ?? false }}>
      <Show when={known()}>
        {(tool) => (
          <Show when={toolIcon(tool())}>
            {(icon) => (
              <img
                class="tool-combo__icon agent-type-select__option-icon"
                src={icon()}
                alt=""
                width="18"
                height="18"
              />
            )}
          </Show>
        )}
      </Show>
      <input
        ref={input}
        id={props.id}
        class="header-combo__input tool-combo__input"
        classList={{ 'tool-combo__input--icon': !!known() && !!toolIcon(known()!) }}
        type="text"
        role="combobox"
        aria-label={props.ariaLabel}
        aria-expanded={open()}
        aria-controls={listId()}
        aria-autocomplete="list"
        aria-activedescendant={open() && active() >= 0 ? optionId(active()) : undefined}
        autocomplete="off"
        spellcheck={false}
        placeholder={props.placeholder}
        disabled={props.disabled}
        value={shown()}
        onClick={openList}
        onInput={(e) => {
          const typed = e.currentTarget.value;
          setText(typed);
          setEditing(true);
          props.onInput(resolveTool(typed));
          setOpen(true);
          setActive(flat().length > 0 ? 0 : -1);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          setTimeout(close, 120);
          setEditing(false);
          props.onBlur?.();
        }}
      />
      <button
        type="button"
        class="tool-combo__chevron"
        tabIndex={-1}
        aria-label="Show tools"
        disabled={props.disabled}
        onMouseDown={(e) => {
          e.preventDefault();
          input?.focus();
          if (open()) close();
          else openList();
        }}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="16"
          height="16"
          fill="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path d="M15.69 8H8.3c-1.29 0-1.98 1.52-1.13 2.49l3.69 4.22c.6.68 1.66.68 2.26 0l3.69-4.22c.85-.97.16-2.49-1.13-2.49Z" />
        </svg>
      </button>
      <Show when={open() && itemCount() > 0}>
        <div
          id={listId()}
          class="agent-type-select__dropdown tool-combo__menu"
          role="listbox"
          aria-label="Tools"
        >
          <For each={groups()}>
            {(group) => (
              <div role="group" aria-label={group.label ?? 'Other'}>
                <Show when={group.label}>
                  <div class="agent-type-select__group-label" role="presentation">
                    {group.label}
                  </div>
                </Show>
                <For each={group.platforms}>
                  {(platform) => {
                    const index = () => flat().indexOf(platform);
                    return (
                      <div
                        id={optionId(index())}
                        role="option"
                        class="agent-type-select__option"
                        classList={{
                          'agent-type-select__option--selected': props.value === platform,
                          'agent-type-select__option--active': active() === index(),
                        }}
                        aria-selected={active() === index()}
                        onMouseEnter={() => setActive(index())}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          choose(platform);
                        }}
                      >
                        <Show when={toolIcon(platform)}>
                          {(icon) => (
                            <img
                              src={icon()}
                              alt=""
                              width="18"
                              height="18"
                              class="agent-type-select__option-icon"
                            />
                          )}
                        </Show>
                        <span>{PLATFORM_LABELS[platform]}</span>
                      </div>
                    );
                  }}
                </For>
              </div>
            )}
          </For>
          <Show when={freeText()}>
            {(typed) => (
              <div
                id={optionId(flat().length)}
                role="option"
                class="agent-type-select__option tool-combo__free"
                classList={{ 'agent-type-select__option--active': active() === flat().length }}
                aria-selected={active() === flat().length}
                onMouseEnter={() => setActive(flat().length)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(typed());
                }}
              >
                Use "{typed()}"
              </div>
            )}
          </Show>
        </div>
      </Show>
      <Show when={props.invalid && props.errorMessage}>
        <div class="header-combo__error" role="alert">
          {props.errorMessage}
        </div>
      </Show>
    </div>
  );
};

export default ToolComboBox;
