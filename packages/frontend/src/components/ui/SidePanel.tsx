import { createEffect, on, onCleanup, Show, type Component, type JSX } from 'solid-js';
import { Portal } from 'solid-js/web';
import { onPanelLeave, takePanelDirection, type PanelDirection } from '../../services/panel.js';
import type { UnsavedGuard } from '../../services/unsaved-guard.js';
import '../../styles/side-panel.css';

export interface PanelShellProps {
  open: boolean;
  /** Read by a screen reader when the panel opens. */
  label: string;
  onClose: () => void;
  /** Extra class: a panel that needs another width sets it there. */
  class?: string;
  /** Focus goes back to its top when this changes: the panel shows something else. */
  contentKey?: string;
  children: JSX.Element;
}

/** How long a view that left waits for the next one before it shows again. */
const STAYED_MS = 300;

/** Escape belongs to what is on top: an open menu or a dialog over the panel takes it first. */
const isTakenElsewhere = (event: KeyboardEvent, panel: HTMLElement): boolean => {
  if (event.defaultPrevented) return true;
  const dialog = (event.target as HTMLElement | null)?.closest?.('[role="dialog"]');
  return !!dialog && dialog !== panel;
};

/**
 * The frame of a panel that slides in from the right. The page behind stays
 * usable, so a click on another row of a list switches the panel to it: it is
 * a dialog that does not trap focus. Focus enters it on open and goes back to
 * what opened it on close.
 */
export const PanelShell: Component<PanelShellProps> = (props) => {
  let panel!: HTMLElement;
  let opener: HTMLElement | null = null;

  createEffect(
    on(
      () => props.open,
      (open, wasOpen) => {
        // `open` is often read from the address, which changes while the panel
        // stays open: only an opening takes focus.
        if (open === !!wasOpen) return;
        if (open) {
          opener = document.activeElement as HTMLElement | null;
          panel.focus({ preventScroll: true });
        } else if (wasOpen && opener && document.contains(opener)) {
          // Only when focus would be lost: a click elsewhere on the page keeps its own.
          const active = document.activeElement;
          if (!active || active === document.body || panel.contains(active)) opener.focus();
        }
      },
    ),
  );

  // The key is often read from the address, which also changes when the page
  // behind filters its list: focus then stays where the person types.
  let shownKey = props.contentKey;
  createEffect(() => {
    const key = props.contentKey;
    if (key === shownKey) return;
    shownKey = key;
    if (!props.open) return;
    panel.focus({ preventScroll: true });
    const direction = takePanelDirection();
    if (direction) slide(direction, 'in');
  });

  // Going further in the panel, or back: the content leaves on one side and the
  // next one comes from the other, so the change reads as a new view.
  let leaving: Animation | undefined;
  const slide = (direction: PanelDirection, way: 'in' | 'out'): Promise<unknown> | undefined => {
    const body = panel.querySelector<HTMLElement>('.side-panel__body');
    if (!body?.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return undefined;
    }
    const side = direction === 'forward' ? 1 : -1;
    const away = { opacity: 0, transform: `translateX(${(way === 'in' ? side : -side) * 24}px)` };
    const here = { opacity: 1, transform: 'translateX(0)' };
    leaving?.cancel();
    if (way === 'in') {
      leaving = undefined;
      body.scrollTop = 0;
      return body.animate([away, here], { duration: 180, easing: 'ease-out' }).finished;
    }
    const gone = body.animate([here, away], { duration: 120, easing: 'ease-in', fill: 'forwards' });
    leaving = gone;
    // The next view may never come (unsaved changes keep this one): the content shows again.
    const back = () =>
      setTimeout(() => {
        if (leaving !== gone) return;
        gone.cancel();
        leaving = undefined;
      }, STAYED_MS);
    void gone.finished.then(back, () => undefined);
    return gone.finished;
  };
  onCleanup(onPanelLeave((direction) => (props.open ? slide(direction, 'out') : undefined)));

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !props.open || isTakenElsewhere(event, panel)) return;
    props.onClose();
  };
  document.addEventListener('keydown', onKeyDown);
  onCleanup(() => document.removeEventListener('keydown', onKeyDown));

  return (
    <aside
      ref={panel}
      class={`drawer ${props.class ?? ''}`}
      classList={{ 'drawer--open': props.open }}
      role="dialog"
      aria-label={props.label}
      aria-hidden={!props.open}
      inert={!props.open}
      tabindex="-1"
    >
      {props.children}
    </aside>
  );
};

export interface SidePanelProps extends Omit<PanelShellProps, 'children'> {
  title: JSX.Element;
  /** The same content as a page of its own. */
  pageHref?: string;
  /** Set when the panel was reached from another view of the panel. */
  onBack?: () => void;
  backLabel?: string;
  footer?: JSX.Element;
  guard?: UnsavedGuard;
  children: JSX.Element;
}

/** A panel with its header (back, title, full page, close), a body that scrolls and a footer. */
const SidePanel: Component<SidePanelProps> = (props) => (
  <PanelShell
    open={props.open}
    label={props.label}
    onClose={props.onClose}
    contentKey={props.contentKey}
    class={`side-panel ${props.class ?? ''}`}
  >
    <Show when={props.open}>
      <header class="side-panel__header">
        <Show when={props.onBack}>
          <button type="button" class="side-panel__back" onClick={() => props.onBack!()}>
            ← {props.backLabel ?? 'Back'}
          </button>
        </Show>
        <div class="side-panel__title-row">
          <h2 class="side-panel__title">{props.title}</h2>
          <span class="side-panel__actions">
            <Show when={props.pageHref}>
              <a
                class="side-panel__icon"
                href={props.pageHref}
                aria-label="Open as a page"
                title="Open as a page"
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M15 3h6v6M21 3l-7 7M9 21H3v-6M3 21l7-7" />
                </svg>
              </a>
            </Show>
            <button
              type="button"
              class="side-panel__icon"
              onClick={() => props.onClose()}
              aria-label="Close"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </span>
        </div>
      </header>
      <div class="side-panel__body">{props.children}</div>
      <Show when={props.footer}>
        <footer class="side-panel__footer">{props.footer}</footer>
      </Show>
      <Show when={props.guard?.asking()}>
        <UnsavedQuestion guard={props.guard!} />
      </Show>
    </Show>
  </PanelShell>
);

/**
 * Asked in a modal at the center of the screen when the panel would close with
 * changes that are not saved. Discard sits alone on the left, away from Save.
 */
export const UnsavedQuestion: Component<{ guard: UnsavedGuard }> = (props) => (
  <Portal>
    <div class="modal-overlay" onClick={props.guard.stay}>
      <div
        class="modal-card unsaved-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="unsaved-modal-title"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          props.guard.stay();
        }}
      >
        <h2 class="modal-card__title" id="unsaved-modal-title">
          Discard your changes?
        </h2>
        <p class="modal-card__desc">You have changes that are not saved yet.</p>
        <div class="confirm-modal__footer unsaved-modal__footer">
          <button type="button" class="btn btn--danger btn--sm" onClick={props.guard.discard}>
            Discard
          </button>
          <span class="unsaved-modal__spacer" />
          <button
            type="button"
            class="btn btn--outline btn--sm"
            ref={(element) => queueMicrotask(() => element.focus())}
            onClick={props.guard.stay}
          >
            Keep editing
          </button>
          <Show when={props.guard.canSave()}>
            <button
              type="button"
              class="btn btn--primary btn--sm"
              onClick={() => void props.guard.save()}
            >
              Save
            </button>
          </Show>
        </div>
      </div>
    </div>
  </Portal>
);

export default SidePanel;
