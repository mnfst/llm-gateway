import { onCleanup, onMount, type Component } from 'solid-js';
import { Portal } from 'solid-js/web';
import { useFocusTrap } from '../../services/use-focus-trap.js';

interface Props {
  title: string;
  /** What the action does, and what it leaves alone. */
  description: string;
  /** The name of the button that goes ahead. */
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

let confirmCount = 0;

function onEscape(event: KeyboardEvent, cancel: () => void): void {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  cancel();
}

/** The button that goes ahead. */
const ConfirmButton: Component<{ label: string; onConfirm: () => void }> = (props) => (
  <button type="button" class="btn btn--danger btn--sm" onClick={() => props.onConfirm()}>
    {props.label}
  </button>
);

/** Asks before an action that cannot be taken back. Escape and "Cancel" change nothing. */
const WorkflowConfirm: Component<Props> = (props) => {
  let card: HTMLDivElement | undefined;
  let cancel: HTMLButtonElement | undefined;
  const id = `wf-confirm-${(confirmCount += 1)}`;
  useFocusTrap(
    () => true,
    () => card,
    { initialFocus: () => cancel },
  );
  // Only this dialog answers Escape: the step settings behind it stay open.
  const onKeyDown = (event: KeyboardEvent) => onEscape(event, props.onCancel);
  onMount(() => document.addEventListener('keydown', onKeyDown, true));
  onCleanup(() => document.removeEventListener('keydown', onKeyDown, true));
  return (
    <Portal>
      <div class="modal-overlay">
        <div
          ref={card}
          class="modal-card"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-desc`}
        >
          <h2 class="modal-card__title" id={`${id}-title`}>
            {props.title}
          </h2>
          <p class="modal-card__desc" id={`${id}-desc`}>
            {props.description}
          </p>
          <div class="confirm-modal__footer">
            <button
              ref={cancel}
              type="button"
              class="btn btn--outline btn--sm"
              onClick={() => props.onCancel()}
            >
              Cancel
            </button>
            <ConfirmButton label={props.confirmLabel} onConfirm={props.onConfirm} />
          </div>
        </div>
      </div>
    </Portal>
  );
};

export default WorkflowConfirm;
