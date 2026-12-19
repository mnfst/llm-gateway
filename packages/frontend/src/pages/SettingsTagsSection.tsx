import { createEffect, createSignal, Show, untrack, type Component } from 'solid-js';
import type { AgentPlatform, Tags } from 'manifest-shared';
import TagEditor, { type TagEditorState } from '../components/TagEditor.jsx';
import PlatformTagRow from '../components/PlatformTagRow.jsx';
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
  /** The key's saved platform: the first row, a predefined tag with a select. */
  platform?: () => string | null;
  onPlatformSaved?: (platform: AgentPlatform) => unknown;
  /** Told whether the editor holds unsaved edits, each time that changes. */
  onDirtyChange?: (dirty: boolean) => void;
}

/**
 * The Tags section of a key's settings: edit the rows, then Save replaces the
 * key's tags. When the saved tags change elsewhere (another tab, the CLI, MCP)
 * the editor starts again from them, unless it holds unsaved edits.
 */
const SettingsTagsSection: Component<Props> = (props) => {
  const [state, setState] = createSignal<TagEditorState>({ tags: {}, valid: true });
  // The key's saved tags the editor was last seeded with, or saved itself.
  const [baseline, setBaseline] = createSignal<Tags>({});
  // Which key the editor shows; a new object remounts it from the baseline.
  const [editor, setEditor] = createSignal<{ agentName: string } | null>(null);
  const [saving, setSaving] = createSignal(false);

  createEffect(() => {
    const agentName = props.agentName();
    if (!props.loaded()) return;
    const server = props.tags() ?? {};
    untrack(() => {
      const sameKey = editor()?.agentName === agentName;
      if (sameKey && sameTags(server, baseline())) return;
      const unsaved = sameKey && (!sameTags(state().tags, baseline()) || !state().valid);
      setBaseline(server);
      if (!unsaved) setEditor({ agentName });
    });
  });

  const changed = () => !sameTags(state().tags, baseline());
  // Unsaved edits: changed tags, or a row not complete or valid yet (it is
  // left out of the tags). Only while this key's editor is on screen.
  const dirty = () => props.loaded() && (changed() || !state().valid);
  createEffect(() => props.onDirtyChange?.(dirty()));
  const canSave = () => props.loaded() && changed() && state().valid && !saving();

  const handleSave = async () => {
    if (!canSave()) return;
    const agentName = props.agentName();
    setSaving(true);
    try {
      const sent = state().tags;
      const result = await updateAgent(agentName, { tags: sent });
      // A late answer for a key the user already left must not become the
      // baseline of the key now on screen.
      if (props.agentName() === agentName) {
        setBaseline((result?.['tags'] as Tags | undefined) ?? sent);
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
            Tags let you see the total cost of all keys of one project, client or team. Every
            request this key sends carries its tags. A change applies from the next request and
            never rewrites past ones. The platform is saved as soon as you pick it, and the agent
            instructions below follow it.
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
            when={props.loaded() && editor()?.agentName === props.agentName() ? editor() : null}
            keyed
            fallback={<div class="skeleton skeleton--text" style="width: 60%;" />}
          >
            <PlatformTagRow
              agentName={props.agentName()}
              platform={props.platform?.() ?? null}
              disabled={saving()}
              onSaved={(platform) => props.onPlatformSaved?.(platform)}
            />
            <TagEditor
              idPrefix="key-tags"
              initial={untrack(baseline)}
              onChange={setState}
              disabled={saving()}
            />
          </Show>
        </div>
        <div class="settings-card__footer" style="gap: var(--gap-sm);">
          <Show when={dirty() && !saving()}>
            {/* A new editor object remounts the rows from the saved tags. */}
            <button
              class="btn btn--ghost btn--sm"
              onClick={() => setEditor({ agentName: props.agentName() })}
            >
              Discard changes
            </button>
          </Show>
          <button
            class="btn btn--primary btn--sm"
            onClick={() => void handleSave()}
            disabled={!canSave()}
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
