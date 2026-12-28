import { createSignal, Show, type Component } from 'solid-js';
import type { GuardrailConnection } from 'manifest-shared';
import { deleteGuardrail } from '../../services/api/guardrails.js';
import GuardrailDialog from './GuardrailDialog.jsx';

interface GuardrailRemoveDialogProps {
  connection: GuardrailConnection;
  onClose: () => void;
  onRemoved: (removed: GuardrailConnection) => void;
}

/** Asks before a connection is removed, and shows the server's refusal when a workflow uses it. */
const GuardrailRemoveDialog: Component<GuardrailRemoveDialogProps> = (props) => {
  const [removing, setRemoving] = createSignal(false);
  const [refusal, setRefusal] = createSignal<string | null>(null);

  const remove = async () => {
    if (removing()) return;
    setRemoving(true);
    setRefusal(null);
    try {
      await deleteGuardrail(props.connection.id);
      props.onRemoved(props.connection);
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : 'The guardrail could not be removed');
      setRemoving(false);
    }
  };

  return (
    <GuardrailDialog
      titleId="guardrail-remove-title"
      title="Remove guardrail"
      description={`${props.connection.name} will be removed from your account. This cannot be undone. A guardrail that a key's workflow still uses cannot be removed.`}
      onClose={props.onClose}
    >
      <Show when={refusal()}>
        <div class="guardrail-dialog__alert" role="alert">
          {refusal()}
        </div>
      </Show>
      <div class="confirm-modal__footer">
        <button type="button" class="btn btn--ghost btn--sm" onClick={props.onClose}>
          Cancel
        </button>
        <button
          type="button"
          class="btn btn--danger btn--sm"
          aria-disabled={removing()}
          onClick={() => void remove()}
        >
          {removing() ? <span class="spinner" /> : 'Remove'}
        </button>
      </div>
    </GuardrailDialog>
  );
};

export default GuardrailRemoveDialog;
