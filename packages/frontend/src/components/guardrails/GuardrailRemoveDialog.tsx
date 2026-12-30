import { createSignal, Show, type Component } from 'solid-js';
import type { GuardrailConnection } from 'manifest-shared';
import { deleteGuardrail } from '../../services/api/guardrails.js';
import { guardrailNoun, guardrailUsedBy } from '../../services/guardrail-display.js';
import { GuardrailUsedBy } from './GuardrailConnectionRow.jsx';
import GuardrailDialog from './GuardrailDialog.jsx';

interface GuardrailRemoveDialogProps {
  connection: GuardrailConnection;
  onClose: () => void;
  onRemoved: (removed: GuardrailConnection) => void;
}

/** A connection a workflow uses is not removed: the dialog names the keys, and has no Remove. */
const InUse: Component<{ keys: string[]; onClose: () => void }> = (props) => (
  <>
    <div class="guardrail-dialog__used-by">
      <GuardrailUsedBy keys={props.keys} all onNavigate={props.onClose} />
    </div>
    <div class="confirm-modal__footer">
      <button type="button" class="btn btn--outline btn--sm" onClick={props.onClose}>
        Close
      </button>
    </div>
  </>
);

/** What the dialog says under its title: what removing does, or why it cannot be done. */
function removeDescription(name: string, usedBy: string[]): string {
  if (usedBy.length === 0)
    return `${name} will be removed from your account. This cannot be undone.`;
  const keys = usedBy.length === 1 ? 'this key' : 'each of these keys';
  return `${name} cannot be removed while a workflow uses it. Take its step out of the workflow of ${keys}, then remove it.`;
}

/** Removes the connection, once. What the server refuses is kept as a sentence to show. */
function createRemoval(props: GuardrailRemoveDialogProps, noun: string) {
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
      setRefusal(error instanceof Error ? error.message : `The ${noun} could not be removed`);
      setRemoving(false);
    }
  };
  return { removing, refusal, remove };
}

/**
 * Asks before a connection is removed. One that a key's workflow uses cannot
 * be: the dialog then says which keys, with a link to the workflow of each.
 * The server refuses it too, and its sentence is shown if it ever does.
 */
const GuardrailRemoveDialog: Component<GuardrailRemoveDialogProps> = (props) => {
  // The dialog is mounted for one connection and never switches.
  const noun = guardrailNoun(props.connection.provider);
  const usedBy = guardrailUsedBy(props.connection);
  const inUse = usedBy.length > 0;
  const { removing, refusal, remove } = createRemoval(props, noun);

  return (
    <GuardrailDialog
      titleId="guardrail-remove-title"
      title={inUse ? `This ${noun} is in use` : `Remove ${noun}`}
      description={removeDescription(props.connection.name, usedBy)}
      onClose={props.onClose}
    >
      <Show when={!inUse} fallback={<InUse keys={usedBy} onClose={props.onClose} />}>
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
      </Show>
    </GuardrailDialog>
  );
};

export default GuardrailRemoveDialog;
