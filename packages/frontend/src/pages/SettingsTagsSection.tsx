import { createEffect, createSignal, on, Show, type Component } from 'solid-js';
import type { Tags } from 'manifest-shared';
import TagEditor, { type TagEditorState } from '../components/TagEditor.jsx';
import { TagChips } from '../components/TagChip.jsx';
import { updateAgent } from '../services/api.js';
import { toast } from '../services/toast-store.js';

/** Same pairs, whatever their order. */
export function sameTags(a: Tags, b: Tags): boolean {
  const aNames = Object.keys(a);
  if (aNames.length !== Object.keys(b).length) return false;
  return aNames.every(
    (name) => Object.prototype.hasOwnProperty.call(b, name) && a[name] === b[name],
  );
}

interface Props {
  agentName: () => string;
  /** The key's saved tags. */
  tags: () => Tags | undefined;
  /** True once the details of THIS key are loaded: the editor starts from them. */
  loaded: () => boolean;
  onSaved: () => unknown;
}

/** The Tags section of a key's settings: edit the rows, then Save replaces the key's tags. */
const SettingsTagsSection: Component<Props> = (props) => {
  const [state, setState] = createSignal<TagEditorState>({ tags: {}, valid: true });
  const [saved, setSaved] = createSignal<Tags | null>(null);
  const [saving, setSaving] = createSignal(false);

  // Another key's settings start from that key's saved tags.
  createEffect(on(props.agentName, () => setSaved(null), { defer: true }));

  const baseline = (): Tags => saved() ?? props.tags() ?? {};
  const changed = () => !sameTags(state().tags, baseline());

  const handleSave = async () => {
    if (!changed() || !state().valid || saving()) return;
    const agentName = props.agentName();
    setSaving(true);
    try {
      const sent = state().tags;
      const result = await updateAgent(agentName, { tags: sent });
      // A late answer for a key the user already left must not become the
      // baseline of the key now on screen.
      if (props.agentName() === agentName) {
        setSaved((result?.['tags'] as Tags | undefined) ?? sent);
      }
      toast.success('Tags saved');
      props.onSaved();
    } catch {
      // fetchMutate already shows the backend error.
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <h2 class="settings-section__title">Tags</h2>
      <div class="settings-card">
        <div class="settings-card__body">
          <span class="settings-card__label-desc tag-editor__hint" style="display: block;">
            Every request this key sends carries its tags. A change applies from the next request
            and never rewrites past ones.
          </span>
          <Show when={props.loaded() && Object.keys(baseline()).length > 0}>
            <div class="settings-tags__pages" data-testid="settings-tag-pages">
              <span class="settings-card__label-desc">
                Open a tag to see its spend and requests:
              </span>
              <TagChips tags={baseline()} />
            </div>
          </Show>
          <Show
            when={props.loaded() ? props.agentName() : null}
            keyed
            fallback={<div class="skeleton skeleton--text" style="width: 60%;" />}
          >
            <TagEditor
              idPrefix="key-tags"
              initial={props.tags()}
              onChange={setState}
              disabled={saving()}
            />
          </Show>
        </div>
        <div class="settings-card__footer">
          <button
            class="btn btn--primary btn--sm"
            onClick={() => void handleSave()}
            disabled={saving() || !changed() || !state().valid}
          >
            {saving() ? (
              <>
                <span class="spinner" />
                <span class="sr-only">Saving...</span>
              </>
            ) : (
              'Save tags'
            )}
          </button>
        </div>
      </div>
    </>
  );
};

export default SettingsTagsSection;
