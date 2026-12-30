import { onCleanup, onMount, type ParentComponent } from 'solid-js';
import { Portal } from 'solid-js/web';
import { useFocusTrap } from '../../services/use-focus-trap.js';
import '../../styles/guardrail-dialogs.css';

interface GuardrailDialogProps {
  /** Id of the title element, unique among the dialogs of the page. */
  titleId: string;
  title: string;
  description: string;
  /** A class of its own for a dialog that is not sized like the others. */
  class?: string;
  onClose: () => void;
}

/**
 * The shell the dialogs of the Guardrails and Decision models pages share, and
 * the one a held answer is reviewed in. It is mounted while the dialog is
 * open: focus goes in on mount and back to the opener on unmount.
 */
const GuardrailDialog: ParentComponent<GuardrailDialogProps> = (props) => {
  let card: HTMLDivElement | undefined;
  // A drag that starts in a field and ends on the backdrop is not a click on
  // the backdrop: only a press that began there closes the dialog.
  let pressedBackdrop = false;

  useFocusTrap(
    () => true,
    () => card,
  );

  // On the document, not on the card: Escape must also close the dialog when
  // the focus left it, as it does when the browser drops it to the page. A
  // field that used the key for itself (the open menu of a combobox) stopped
  // it: the dialog then stays.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.cancelBubble) return;
    props.onClose();
  };
  onMount(() => document.addEventListener('keydown', onKeyDown));
  onCleanup(() => document.removeEventListener('keydown', onKeyDown));

  return (
    <Portal>
      <div
        class="modal-overlay"
        onMouseDown={(event) => {
          pressedBackdrop = event.target === event.currentTarget;
        }}
        onClick={(event) => {
          if (pressedBackdrop && event.target === event.currentTarget) props.onClose();
        }}
      >
        <div
          ref={card}
          class={`modal-card guardrail-dialog${props.class ? ` ${props.class}` : ''}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={props.titleId}
        >
          <h2 class="modal-card__title" id={props.titleId}>
            {props.title}
          </h2>
          <p class="modal-card__desc">{props.description}</p>
          {props.children}
        </div>
      </div>
    </Portal>
  );
};

export default GuardrailDialog;
