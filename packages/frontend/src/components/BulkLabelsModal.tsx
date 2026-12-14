import { createSignal, Show, type Component } from 'solid-js';
import { formatLabel, validateLabelName, type Labels } from 'manifest-shared';
import HeaderComboBox from './HeaderComboBox.jsx';
import LabelEditor, {
  toLabelName,
  useLabelSuggestions,
  type LabelEditorState,
} from './LabelEditor.jsx';
import { bulkUpdateLabels } from '../services/api.js';
import { toast } from '../services/toast-store.js';

export type BulkLabelsMode = 'add' | 'remove';

interface Props {
  mode: BulkLabelsMode;
  /** Names of the selected keys. */
  agents: string[];
  onClose: () => void;
  onDone: () => unknown;
}

const keysText = (count: number) => `${count} ${count === 1 ? 'key' : 'keys'}`;

/**
 * The Keys list's "Add label" and "Remove label" dialogs. Both call
 * POST /agent-labels/bulk once: if one key would break a rule, no key changes
 * and the error names that key.
 */
const BulkLabelsModal: Component<Props> = (props) => {
  const [addState, setAddState] = createSignal<LabelEditorState>({ labels: {}, valid: true });
  const [removeName, setRemoveName] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);
  const [saving, setSaving] = createSignal(false);
  const suggestions = useLabelSuggestions();

  const addLabels = (): Labels => addState().labels;
  const removeError = () => {
    const name = removeName().trim();
    return name ? validateLabelName(name) : null;
  };
  const canSubmit = () =>
    !saving() &&
    (props.mode === 'add'
      ? addState().valid && Object.keys(addLabels()).length > 0
      : removeName().trim() !== '' && removeError() === null);

  const submit = async () => {
    if (!canSubmit()) return;
    setSaving(true);
    setError(null);
    try {
      if (props.mode === 'add') {
        const labels = addLabels();
        const { changed } = await bulkUpdateLabels({ agents: props.agents, set: labels });
        const [name, value] = Object.entries(labels)[0]!;
        // `changed` counts the keys that did not already carry this exact label.
        toast.success(
          changed === 0
            ? `Every selected key already had ${formatLabel(name, value)}`
            : `${formatLabel(name, value)} added to ${keysText(changed)}`,
        );
      } else {
        const name = removeName().trim();
        const { changed } = await bulkUpdateLabels({ agents: props.agents, unset: [name] });
        // `changed` counts the keys that carried the name and lost it.
        toast.success(
          changed === 0
            ? `No selected key had the label "${name}"`
            : `Label "${name}" removed from ${keysText(changed)}`,
        );
      }
      await props.onDone();
    } catch (err) {
      // fetchMutate already shows the error as a toast; keep it in the dialog too.
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const title = () => (props.mode === 'add' ? 'Add label' : 'Remove label');

  return (
    <div
      class="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div
        class="modal-card"
        style="max-width: 480px;"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-labels-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') props.onClose();
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement && !e.defaultPrevented) {
            void submit();
          }
        }}
      >
        <h2 class="modal-card__title" id="bulk-labels-title">
          {title()}
        </h2>
        <p class="modal-card__desc">
          {props.mode === 'add'
            ? `Set this label on ${keysText(props.agents.length)}. A key that already has the name takes the new value.`
            : `Remove this label from ${keysText(props.agents.length)}. Past requests keep their labels.`}
        </p>

        <Show
          when={props.mode === 'add'}
          fallback={
            <HeaderComboBox
              id="bulk-remove-name"
              ariaLabel="Label name"
              value={removeName()}
              normalize={toLabelName}
              onInput={setRemoveName}
              suggestions={suggestions.names()}
              placeholder="name"
              invalid={removeError() !== null}
              errorMessage={removeError() ?? undefined}
              disabled={saving()}
              freeForm={false}
            />
          }
        >
          <LabelEditor idPrefix="bulk-add" single onChange={setAddState} disabled={saving()} />
        </Show>

        <Show when={error()}>
          <div class="bulk-labels__error" role="alert">
            {error()}
          </div>
        </Show>

        <div class="modal-card__footer">
          <button type="button" class="btn btn--ghost btn--sm" onClick={props.onClose}>
            Cancel
          </button>
          <button
            type="button"
            class="btn btn--primary btn--sm"
            onClick={() => void submit()}
            disabled={!canSubmit()}
          >
            {saving() ? <span class="spinner" /> : title()}
          </button>
        </div>
      </div>
    </div>
  );
};

export default BulkLabelsModal;
