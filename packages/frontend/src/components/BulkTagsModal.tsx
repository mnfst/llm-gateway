import { createSignal, Show, type Component } from 'solid-js';
import { formatTag, validateTagName, type Tags } from 'manifest-shared';
import HeaderComboBox from './HeaderComboBox.jsx';
import TagEditor, { toTagName, useTagSuggestions, type TagEditorState } from './TagEditor.jsx';
import { bulkUpdateTags } from '../services/api.js';
import { toast } from '../services/toast-store.js';
import { useFocusTrap } from '../services/use-focus-trap.js';

export type BulkTagsMode = 'add' | 'remove';

interface Props {
  mode: BulkTagsMode;
  /** Names of the selected keys. */
  agents: string[];
  onClose: () => void;
  onDone: () => unknown;
}

const keysText = (count: number) => `${count} ${count === 1 ? 'key' : 'keys'}`;

/**
 * The Keys list's "Add tag" and "Remove tag" dialogs. Both call
 * POST /agent-tags/bulk once: if one key would break a rule, no key changes
 * and the error names that key.
 */
const BulkTagsModal: Component<Props> = (props) => {
  const [addState, setAddState] = createSignal<TagEditorState>({ tags: {}, valid: true });
  const [removeName, setRemoveName] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);
  const [saving, setSaving] = createSignal(false);
  const suggestions = useTagSuggestions();

  const addTags = (): Tags => addState().tags;
  const removeError = () => {
    const name = removeName().trim();
    return name ? validateTagName(name) : null;
  };
  const canSubmit = () =>
    !saving() &&
    (props.mode === 'add'
      ? addState().valid && Object.keys(addTags()).length > 0
      : removeName().trim() !== '' && removeError() === null);

  const submit = async () => {
    if (!canSubmit()) return;
    setSaving(true);
    setError(null);
    try {
      if (props.mode === 'add') {
        const tags = addTags();
        const { changed } = await bulkUpdateTags({ agents: props.agents, set: tags });
        const [name, value] = Object.entries(tags)[0]!;
        // `changed` counts the keys that did not already carry this exact tag.
        toast.success(
          changed === 0
            ? `Every selected key already had ${formatTag(name, value)}`
            : `${formatTag(name, value)} added to ${keysText(changed)}`,
        );
      } else {
        const name = removeName().trim();
        const { changed } = await bulkUpdateTags({ agents: props.agents, unset: [name] });
        // `changed` counts the keys that carried the name and lost it.
        toast.success(
          changed === 0
            ? `No selected key had the tag "${name}"`
            : `Tag "${name}" removed from ${keysText(changed)}`,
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

  const title = () => (props.mode === 'add' ? 'Add tag' : 'Remove tag');

  // The dialog is mounted only while open: focus goes to its first field, Tab
  // stays inside, and focus returns to the button that opened it on close. A
  // done add or remove clears the selection and its toolbar with that button,
  // so focus then goes to the page's main content.
  let card: HTMLDivElement | undefined;
  useFocusTrap(
    () => true,
    () => card,
    {
      initialFocus: () => card?.querySelector('input') ?? undefined,
      fallbackFocus: () => document.getElementById('main-content'),
    },
  );

  return (
    <div
      class="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div
        ref={card}
        class="modal-card"
        style="max-width: 480px;"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-tags-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') props.onClose();
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement && !e.defaultPrevented) {
            void submit();
          }
        }}
      >
        <h2 class="modal-card__title" id="bulk-tags-title">
          {title()}
        </h2>
        <p class="modal-card__desc">
          {props.mode === 'add'
            ? `Set this tag on ${keysText(props.agents.length)}. A key that already has the name takes the new value.`
            : `Remove this tag from ${keysText(props.agents.length)}. Past requests keep their tags.`}
        </p>

        <Show
          when={props.mode === 'add'}
          fallback={
            <HeaderComboBox
              id="bulk-remove-name"
              ariaLabel="Tag name"
              value={removeName()}
              normalize={toTagName}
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
          <TagEditor idPrefix="bulk-add" single onChange={setAddState} disabled={saving()} />
        </Show>

        <Show when={error()}>
          <div class="bulk-tags__error" role="alert">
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

export default BulkTagsModal;
