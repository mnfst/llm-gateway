import { createEffect, createSignal, For, onCleanup, Show, type Component } from 'solid-js';
import type { RoutingProvider } from '../services/api.js';

interface RouteKeyChipProps {
  /** The usable connections of the route's provider and sign-in type, in priority order. */
  keys: RoutingProvider[];
  /** The connection the route is pinned to. None: the first connection that works. */
  currentLabel?: string | null;
  modelLabel: string;
  usedLabels?: () => Set<string>;
  onPick: (label: string | null) => void | Promise<void>;
  buttonClass: string;
  disabled?: boolean;
  /** Offers "First available", which takes the pin off. */
  allowClear?: boolean;
  leadingMargin?: boolean;
  menuMinWidth?: number;
  stopPropagation?: boolean;
  /** Shown when the route has no connection to pick from, such as a local model. */
  staticLabel?: string;
}

export const FIRST_AVAILABLE = 'first available';
const firstAvailableTitle = (keys: RoutingProvider[]) =>
  `Manifest uses the first of these connections, in their order, that serves this model${
    keys[0] ? `: ${keys[0].label} today` : ''
  }.`;

/**
 * Says which connection serves a model in a route: "via Personal", or
 * "via first available" when the route is not pinned and several connections
 * can serve it. With several connections it is a menu to pin one.
 */
const RouteKeyChip: Component<RouteKeyChipProps> = (props) => {
  const [open, setOpen] = createSignal(false);
  let containerRef: HTMLSpanElement | undefined;

  createEffect(() => {
    if (!open()) return;
    const handler = (e: MouseEvent) => {
      if (containerRef && !containerRef.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    onCleanup(() => document.removeEventListener('mousedown', handler));
  });

  const stop = (event: Event) => {
    if (props.stopPropagation) event.stopPropagation();
  };
  const several = () => props.keys.length > 1;
  const pinned = () => props.currentLabel || null;
  const displayLabel = () =>
    pinned() ?? (several() ? FIRST_AVAILABLE : (props.keys[0]?.label ?? props.staticLabel ?? ''));
  const usedLabels = () => props.usedLabels?.() ?? new Set<string>();
  const isPinnedTo = (label: string) => pinned()?.toLowerCase() === label.toLowerCase();

  return (
    <Show
      when={several()}
      fallback={
        <Show when={displayLabel()}>
          <span
            class="route-via"
            classList={{ 'route-via--spaced': !!props.leadingMargin }}
            title={`${props.modelLabel} is served by your ${displayLabel()} connection`}
          >
            via <span class="route-via__name">{displayLabel()}</span>
          </span>
        </Show>
      }
    >
      <span ref={containerRef} class="route-via__picker">
        <button
          type="button"
          class={`${props.buttonClass} route-via route-via--menu`}
          classList={{ 'route-via--spaced': !!props.leadingMargin }}
          aria-haspopup="listbox"
          aria-expanded={open()}
          aria-label={`Connection for ${props.modelLabel}: ${displayLabel()}. Click to change.`}
          title={pinned() ? displayLabel() : firstAvailableTitle(props.keys)}
          disabled={props.disabled}
          onClick={(event) => {
            stop(event);
            setOpen(!open());
          }}
        >
          via <span class="route-via__name">{displayLabel()}</span>
          <span aria-hidden="true">▾</span>
        </button>
        <Show when={open()}>
          <ul
            role="listbox"
            aria-label="Choose a connection"
            class="route-via__menu"
            style={`min-width: ${props.menuMinWidth ?? 180}px;`}
            onClick={stop}
          >
            <Show when={props.allowClear}>
              <li>
                <button
                  type="button"
                  role="option"
                  class="route-via__option route-via__option--first"
                  aria-selected={!pinned()}
                  title={firstAvailableTitle(props.keys)}
                  onClick={(event) => {
                    stop(event);
                    setOpen(false);
                    if (pinned()) void props.onPick(null);
                  }}
                >
                  <span class="route-via__dot" classList={{ 'route-via__dot--on': !pinned() }} />
                  First available
                </button>
              </li>
            </Show>
            <For each={props.keys}>
              {(key) => {
                const usedElsewhere = () => usedLabels().has(key.label.toLowerCase());
                return (
                  <li>
                    <button
                      type="button"
                      role="option"
                      class="route-via__option"
                      classList={{ 'route-via__option--used': usedElsewhere() }}
                      aria-selected={isPinnedTo(key.label)}
                      disabled={props.disabled || usedElsewhere()}
                      title={
                        usedElsewhere()
                          ? `${props.modelLabel} already uses ${key.label} in this route`
                          : undefined
                      }
                      onClick={(event) => {
                        stop(event);
                        setOpen(false);
                        if (!isPinnedTo(key.label)) void props.onPick(key.label);
                      }}
                    >
                      <span
                        class="route-via__dot"
                        classList={{ 'route-via__dot--on': isPinnedTo(key.label) }}
                      />
                      {key.label}
                    </button>
                  </li>
                );
              }}
            </For>
          </ul>
        </Show>
      </span>
    </Show>
  );
};

export default RouteKeyChip;
