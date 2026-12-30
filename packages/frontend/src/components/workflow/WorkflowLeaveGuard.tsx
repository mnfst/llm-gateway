import { Show, createSignal, onCleanup, onMount, type Component } from 'solid-js';
import { Portal } from 'solid-js/web';
import { useBeforeLeave, type BeforeLeaveEventArgs } from '@solidjs/router';
import { useFocusTrap } from '../../services/use-focus-trap.js';

interface Props {
  /** True while the canvas holds changes that were not saved. */
  dirty: boolean;
}

interface DialogProps {
  onStay: () => void;
  onLeave: () => void;
}

/** Escape means "stay". Only this dialog answers: the step drawer behind it stays open. */
function stayOnEscape(onStay: () => void): void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    onStay();
  };
  onMount(() => document.addEventListener('keydown', onKeyDown, true));
  onCleanup(() => document.removeEventListener('keydown', onKeyDown, true));
}

const LeaveDialog: Component<DialogProps> = (props) => {
  let card: HTMLDivElement | undefined;
  let stay: HTMLButtonElement | undefined;
  useFocusTrap(
    () => true,
    () => card,
    { initialFocus: () => stay },
  );
  stayOnEscape(() => props.onStay());
  return (
    <Portal>
      <div class="modal-overlay">
        <div
          ref={card}
          class="modal-card"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="wf-leave-title"
          aria-describedby="wf-leave-desc"
        >
          <h2 class="modal-card__title" id="wf-leave-title">
            Leave without saving?
          </h2>
          <p class="modal-card__desc" id="wf-leave-desc">
            This workflow has changes that are not saved. They are lost if you leave this page.
          </p>
          <div class="confirm-modal__footer">
            <button
              ref={stay}
              type="button"
              class="btn btn--outline btn--sm"
              onClick={() => props.onStay()}
            >
              Stay
            </button>
            <button type="button" class="btn btn--danger btn--sm" onClick={() => props.onLeave()}>
              Leave without saving
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
};

/**
 * Keeps unsaved changes from being lost: a move to another page (another tab
 * of the key, another key) asks first, and the browser asks before the page
 * is closed or reloaded.
 */
const WorkflowLeaveGuard: Component<Props> = (props) => {
  const [pending, setPending] = createSignal<BeforeLeaveEventArgs | null>(null);
  useBeforeLeave((event) => {
    if (!props.dirty || event.defaultPrevented) return;
    event.preventDefault();
    setPending(event);
  });
  const onUnload = (event: BeforeUnloadEvent) => {
    if (!props.dirty) return;
    event.preventDefault();
    // Chrome asks only when a value is set.
    event.returnValue = '';
  };
  onMount(() => window.addEventListener('beforeunload', onUnload));
  onCleanup(() => window.removeEventListener('beforeunload', onUnload));
  const leave = () => {
    const event = pending();
    setPending(null);
    event?.retry(true);
  };
  return (
    <Show when={pending()}>
      <LeaveDialog onStay={() => setPending(null)} onLeave={leave} />
    </Show>
  );
};

export default WorkflowLeaveGuard;
