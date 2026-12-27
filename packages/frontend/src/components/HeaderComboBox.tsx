import { createSignal, For, Show, type Component } from 'solid-js';

export interface HeaderSuggestion {
  label: string;
  sublabel?: string;
  group?: string;
  value: string;
}

interface Props {
  id?: string;
  value: string;
  onInput: (v: string) => void;
  suggestions: HeaderSuggestion[];
  placeholder?: string;
  invalid?: boolean;
  errorMessage?: string;
  disabled?: boolean;
  freeFormHint?: string;
  /** Accessible name of the input when no visible <label for> points at it. */
  ariaLabel?: string;
  /**
   * Rewrites what the user types before it reaches `onInput`, and shows the
   * result in the field at once (the tag editor lowercases names this way).
   */
  normalize?: (v: string) => string;
  /**
   * Offer the typed text as a "custom entry" row when no suggestion matches.
   * Defaults to true. Off, the menu closes once nothing is left to pick (no
   * match, or only the exact text already typed), so it never covers the
   * dialog's buttons for a value the user already typed.
   */
  freeForm?: boolean;
  /** Called when the input loses focus, after the menu closes. */
  onBlur?: () => void;
}

const HeaderComboBox: Component<Props> = (props) => {
  const [open, setOpen] = createSignal(false);
  const [hoverIdx, setHoverIdx] = createSignal(-1);

  const filtered = () => {
    const q = props.value.trim().toLowerCase();
    if (!q) return props.suggestions;
    return props.suggestions.filter(
      (s) => s.value.toLowerCase().includes(q) || s.label.toLowerCase().includes(q),
    );
  };

  // With freeForm off, a menu that only repeats the typed text offers nothing.
  const onlyEcho = () => {
    if (props.freeForm !== false) return false;
    const items = filtered();
    const typed = props.value.trim().toLowerCase();
    return items.length === 1 && items[0]!.value.toLowerCase() === typed;
  };

  const showFreeForm = () =>
    props.freeForm !== false &&
    props.value.trim() !== '' &&
    !props.suggestions.some((s) => s.value.toLowerCase() === props.value.trim().toLowerCase());

  const menuVisible = () => open() && !onlyEcho() && (filtered().length > 0 || showFreeForm());

  const select = (val: string): void => {
    props.onInput(val);
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (!open()) return;
    const items = filtered();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHoverIdx(Math.min(hoverIdx() + 1, items.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHoverIdx(Math.max(hoverIdx() - 1, -1));
    } else if (e.key === 'Enter' && hoverIdx() >= 0) {
      e.preventDefault();
      const pick = items[hoverIdx()];
      if (pick) select(pick.value);
    } else if (e.key === 'Escape') {
      // Escape closes a visible menu only, not the dialog around the field;
      // with no menu on screen it reaches the dialog.
      if (menuVisible()) e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div class="header-combo" classList={{ 'header-combo--invalid': props.invalid ?? false }}>
      <input
        id={props.id}
        class="header-combo__input"
        type="text"
        value={props.value}
        placeholder={props.placeholder}
        disabled={props.disabled}
        autocomplete="off"
        spellcheck={false}
        aria-label={props.ariaLabel}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setTimeout(() => setOpen(false), 120);
          props.onBlur?.();
        }}
        onInput={(e) => {
          const input = e.currentTarget;
          let next = input.value;
          if (props.normalize) {
            const normalized = props.normalize(next);
            if (normalized !== next) {
              const caret = input.selectionStart;
              input.value = normalized;
              input.setSelectionRange(caret, caret);
              next = normalized;
            }
          }
          props.onInput(next);
          setOpen(true);
          setHoverIdx(-1);
        }}
        onKeyDown={onKeyDown}
      />
      <Show when={menuVisible()}>
        <ul class="header-combo__menu" role="listbox">
          <For each={filtered()}>
            {(item, idx) => (
              <li
                role="option"
                aria-selected={hoverIdx() === idx()}
                classList={{ 'header-combo__option--hover': hoverIdx() === idx() }}
                class="header-combo__option"
                onMouseEnter={() => setHoverIdx(idx())}
                onMouseDown={(e) => {
                  e.preventDefault();
                  select(item.value);
                }}
              >
                <div class="header-combo__option-row">
                  <span class="header-combo__option-label">{item.label}</span>
                  <Show when={item.group}>
                    <span class="header-combo__option-group">{item.group}</span>
                  </Show>
                </div>
                <Show when={item.sublabel}>
                  <div class="header-combo__option-sublabel">{item.sublabel}</div>
                </Show>
              </li>
            )}
          </For>
          <Show when={showFreeForm()}>
            <li
              class="header-combo__option header-combo__option--free"
              onMouseDown={(e) => {
                e.preventDefault();
                select(props.value.trim());
              }}
            >
              {props.freeFormHint ?? `Use "${props.value.trim()}" as a custom entry`}
            </li>
          </Show>
        </ul>
      </Show>
      <Show when={props.invalid && props.errorMessage}>
        <div class="header-combo__error" role="alert">
          {props.errorMessage}
        </div>
      </Show>
    </div>
  );
};

export default HeaderComboBox;
