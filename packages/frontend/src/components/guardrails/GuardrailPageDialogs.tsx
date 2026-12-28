import { createSignal, Show, type Component } from 'solid-js';
import {
  GUARDRAIL_PROVIDER_BY_ID,
  type GuardrailConnection,
  type GuardrailProviderDef,
} from 'manifest-shared';
import GuardrailFormDialog from './GuardrailFormDialog.jsx';
import GuardrailRemoveDialog from './GuardrailRemoveDialog.jsx';
import GuardrailTestDialog from './GuardrailTestDialog.jsx';

/** Which dialog of the page is open, and on which guardrail. At most one is. */
export function createGuardrailDialogs() {
  const [connecting, setConnecting] = createSignal<GuardrailProviderDef | null>(null);
  const [editing, setEditing] = createSignal<GuardrailConnection | null>(null);
  const [testing, setTesting] = createSignal<GuardrailConnection | null>(null);
  const [removing, setRemoving] = createSignal<GuardrailConnection | null>(null);
  const close = () => {
    setConnecting(null);
    setEditing(null);
    setTesting(null);
    setRemoving(null);
  };
  return {
    connecting,
    editing,
    testing,
    removing,
    connect: (def: GuardrailProviderDef) => setConnecting(def),
    edit: (connection: GuardrailConnection) => setEditing(connection),
    test: (connection: GuardrailConnection) => setTesting(connection),
    remove: (connection: GuardrailConnection) => setRemoving(connection),
    close,
  };
}

export type GuardrailDialogs = ReturnType<typeof createGuardrailDialogs>;

interface GuardrailPageDialogsProps {
  dialogs: GuardrailDialogs;
  /** A change went through, with the sentence that says which. */
  onChanged: (message: string) => void;
}

/** The dialog that is open, if one is. Each is mounted for the guardrail it was opened on. */
const GuardrailPageDialogs: Component<GuardrailPageDialogsProps> = (props) => (
  <>
    <Show when={props.dialogs.connecting()} keyed>
      {(def) => (
        <GuardrailFormDialog
          def={def}
          onClose={props.dialogs.close}
          onSaved={(saved) => props.onChanged(`${saved.name} connected`)}
        />
      )}
    </Show>
    <Show when={props.dialogs.editing()} keyed>
      {(connection) => (
        <GuardrailFormDialog
          def={GUARDRAIL_PROVIDER_BY_ID[connection.provider]}
          connection={connection}
          onClose={props.dialogs.close}
          onSaved={(saved) => props.onChanged(`${saved.name} saved`)}
        />
      )}
    </Show>
    <Show when={props.dialogs.testing()} keyed>
      {(connection) => (
        <GuardrailTestDialog connection={connection} onClose={props.dialogs.close} />
      )}
    </Show>
    <Show when={props.dialogs.removing()} keyed>
      {(connection) => (
        <GuardrailRemoveDialog
          connection={connection}
          onClose={props.dialogs.close}
          onRemoved={(removed) => props.onChanged(`${removed.name} removed`)}
        />
      )}
    </Show>
  </>
);

export default GuardrailPageDialogs;
