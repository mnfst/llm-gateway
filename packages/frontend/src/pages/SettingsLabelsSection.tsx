import { createEffect, createSignal, on, Show, type Component } from 'solid-js';
import type { Labels } from 'manifest-shared';
import LabelEditor, { type LabelEditorState } from '../components/LabelEditor.jsx';
import { LabelChips } from '../components/LabelChip.jsx';
import { updateAgent } from '../services/api.js';
import { toast } from '../services/toast-store.js';
import { setAgentPlatform } from '../services/agent-platform-store.js';

/** Same pairs, whatever their order. */
export function sameLabels(a: Labels, b: Labels): boolean {
  const aNames = Object.keys(a);
  if (aNames.length !== Object.keys(b).length) return false;
  return aNames.every(
    (name) => Object.prototype.hasOwnProperty.call(b, name) && a[name] === b[name],
  );
}

interface Props {
  agentName: () => string;
  /** The key's saved labels. */
  labels: () => Labels | undefined;
  /** True once the key's details are loaded: the editor starts from them. */
  loaded: () => boolean;
  onSaved: () => unknown;
}

/** The Labels section of a key's settings: edit the rows, then Save replaces the key's labels. */
const SettingsLabelsSection: Component<Props> = (props) => {
  const [state, setState] = createSignal<LabelEditorState>({ labels: {}, valid: true });
  const [saved, setSaved] = createSignal<Labels | null>(null);
  const [saving, setSaving] = createSignal(false);

  // Another key's settings start from that key's saved labels.
  createEffect(on(props.agentName, () => setSaved(null), { defer: true }));

  const baseline = (): Labels => saved() ?? props.labels() ?? {};
  const changed = () => !sameLabels(state().labels, baseline());

  const handleSave = async () => {
    if (!changed() || !state().valid || saving()) return;
    const agentName = props.agentName();
    setSaving(true);
    try {
      const result = await updateAgent(agentName, { labels: state().labels });
      setSaved((result?.['labels'] as Labels | undefined) ?? state().labels);
      // A tool label naming a known tool moved the key's tool (S9-D6).
      if (typeof result?.['agent_platform'] === 'string') {
        setAgentPlatform(result['agent_platform'], result['agent_category'] as string | null);
      }
      toast.success('Labels saved');
      props.onSaved();
    } catch {
      // fetchMutate already shows the backend error.
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <h2 class="settings-section__title">Labels</h2>
      <div class="settings-card">
        <div class="settings-card__body">
          <span class="settings-card__label-desc label-editor__hint" style="display: block;">
            Every request this key sends carries its labels. A change applies from the next request
            and never rewrites past ones.
          </span>
          <Show when={props.loaded() && Object.keys(baseline()).length > 0}>
            <div class="settings-labels__pages" data-testid="settings-label-pages">
              <span class="settings-card__label-desc">
                Open a label to see its spend and requests:
              </span>
              <LabelChips labels={baseline()} />
            </div>
          </Show>
          <Show
            when={props.loaded() ? props.agentName() : null}
            keyed
            fallback={<div class="skeleton skeleton--text" style="width: 60%;" />}
          >
            <LabelEditor
              idPrefix="key-labels"
              initial={props.labels()}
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
              'Save labels'
            )}
          </button>
        </div>
      </div>
    </>
  );
};

export default SettingsLabelsSection;
