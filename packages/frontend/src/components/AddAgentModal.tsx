import {
  createEffect,
  createResource,
  createSignal,
  onCleanup,
  Show,
  type Component,
} from 'solid-js';
import { useNavigate } from '@solidjs/router';
import AgentTypeSelect from './AgentTypeSelect.jsx';
import TagEditor, { type TagEditorState } from './TagEditor.jsx';
import { createAgent } from '../services/api.js';
import { toast } from '../services/toast-store.js';
import { markAgentCreated } from '../services/recent-agents.js';
import { checkIsSelfHosted } from '../services/setup-status.js';
import { refreshAgents } from '../services/sse.js';
import { createTakenKeyNames, uniqueKeyName } from '../services/key-name.js';
import { PLATFORM_LABELS, type AgentCategory, type AgentPlatform } from 'manifest-shared';

/**
 * The "New key" dialog. A key needs a name; its platform and tags are optional.
 * After creation the browser opens the key's page (Connect a platform block).
 */
const AddAgentModal: Component<{ open: boolean; onClose: () => void }> = (props) => {
  const navigate = useNavigate();
  const [name, setName] = createSignal('');
  const [category, setCategory] = createSignal<AgentCategory | null>(null);
  const [platform, setPlatform] = createSignal<AgentPlatform | null>(null);
  const [creating, setCreating] = createSignal(false);
  const [pickerOpen, setPickerOpen] = createSignal(false);
  // Both default ON, sent explicitly: the server default is OFF for Autofix on self-hosted.
  const [autofixEnabled, setAutofixEnabled] = createSignal(true);
  const [recordingEnabled, setRecordingEnabled] = createSignal(true);
  // A new key starts with no tag. The editor reports its tags and whether
  // every row is valid; an invalid row keeps Create disabled.
  const [tagState, setTagState] = createSignal<TagEditorState>({ tags: {}, valid: true });
  // Where the logs live depends on the deployment: self-hosted keeps them in
  // the operator's own database, cloud in the Manifest workspace.
  const [selfHosted] = createResource(checkIsSelfHosted);

  // The user dismissed the modal (overlay click / Escape) while a create was in
  // flight: that create must not toast, mark the key, or navigate afterwards.
  let cancelled = false;
  // Id of the current create attempt: a dismissed or superseded attempt drops its result.
  let attemptToken = 0;
  const beginAttempt = (): number => {
    cancelled = false;
    return ++attemptToken;
  };
  const isStale = (token: number): boolean => cancelled || token !== attemptToken;
  // Reopening invalidates whatever the previous session left in flight, so a
  // user adding a second key is never yanked to the first one mid-typing.
  createEffect(() => {
    if (props.open) attemptToken++;
  });
  // Unmounted mid-request: a dismissal, so a disposed modal never navigates.
  onCleanup(() => {
    cancelled = true;
  });

  const dismiss = () => {
    cancelled = true;
    props.onClose();
    resetForm();
  };

  // Picking a platform names an unnamed key after it ("Claude Code 2" when "Claude Code"
  // is taken), and renames a key still named by the previous pick.
  const takenNames = createTakenKeyNames(() => props.open);
  const [autoName, setAutoName] = createSignal('');
  const handlePlatformChange = (next: AgentPlatform) => {
    const current = name().trim();
    if (!current || current === autoName()) {
      setAutoName(uniqueKeyName(PLATFORM_LABELS[next], takenNames()));
      setName(autoName());
    }
    setPlatform(next);
  };
  const keyTags = () => tagState().tags;

  /**
   * @param token attempt id from {@link beginAttempt}, re-checked after every await.
   * @param autofixChoice the Autofix setting pinned when the submit started.
   */
  const createAgentNow = async (token: number, autofixChoice: boolean) => {
    const agentName = name().trim();
    if (!agentName) return;
    setCreating(true);
    try {
      const result = await createAgent({
        name: agentName,
        ...(category() ? { agent_category: category()! } : {}),
        ...(platform() ? { agent_platform: platform()! } : {}),
        autofix_enabled: autofixChoice,
        record_messages: recordingEnabled(),
        ...(Object.keys(keyTags()).length > 0 ? { tags: keyTags() } : {}),
      });
      // Refresh the sidebar's key list now rather than waiting for the SSE event.
      refreshAgents();
      // The user dismissed the modal while the request was in flight — honour
      // that dismissal and skip every success side effect + the navigation.
      if (isStale(token)) return;
      toast.success(`Key "${agentName}" created`);
      props.onClose();
      resetForm();
      const slug = result?.agent?.name ?? agentName;
      markAgentCreated(slug);
      navigate(`/keys/${encodeURIComponent(slug)}`, {
        state: { newApiKey: result?.apiKey },
      });
    } catch {
      // error toast already shown by fetchMutate
    } finally {
      setCreating(false);
    }
  };

  const handleCreate = async () => {
    if (!name().trim() || !tagState().valid) return;
    // A second submit while the create is already running would issue a
    // duplicate agent-creation request.
    if (creating()) return;
    // The legal line under the toggles is the consent act: the backend records
    // the install-level consent when the create carries autofix_enabled: true.
    await createAgentNow(beginAttempt(), autofixEnabled());
  };

  const resetForm = () => {
    setName('');
    setCategory(null);
    setPlatform(null);
    setAutofixEnabled(true);
    setRecordingEnabled(true);
    setTagState({ tags: {}, valid: true });
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    // A combobox that picks a suggestion on Enter prevents the default: that
    // Enter chooses a tag, it does not submit the dialog.
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && !e.defaultPrevented) {
      handleCreate();
    }
    // Escape with the platform menu open closes only the menu (AgentTypeSelect).
    if (e.key === 'Escape' && !pickerOpen() && !e.defaultPrevented) dismiss();
  };

  return (
    <Show when={props.open}>
      <div class="modal-overlay" onClick={dismiss}>
        <div
          class="modal-card"
          style="max-width: 540px;"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-agent-title"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={handleKeyDown}
        >
          <h2 class="modal-card__title" id="add-agent-title">
            New key
          </h2>
          <p class="modal-card__desc">
            Name your key to start tracking its LLM usage, costs, and requests in real time.
          </p>

          <div class="agent-type-select-row">
            <div title="Optional: the platform this key connects">
              <label class="modal-card__field-label" for="new-key-platform">
                Platform
              </label>
              <AgentTypeSelect
                id="new-key-platform"
                onOpenChange={setPickerOpen}
                category={category()}
                platform={platform()}
                onCategoryChange={setCategory}
                onPlatformChange={handlePlatformChange}
                disabled={creating()}
              />
            </div>
            <div style="flex: 1;">
              <label class="modal-card__field-label" for="agent-name-input">
                Key name
              </label>
              <input
                ref={(el) => requestAnimationFrame(() => el.focus())}
                id="agent-name-input"
                class="modal-card__input modal-card__input--lg"
                type="text"
                placeholder="e.g. My App"
                value={name()}
                onInput={(e) => setName(e.currentTarget.value)}
                disabled={creating()}
              />
            </div>
          </div>

          <div class="add-agent-tags">
            <div class="modal-card__field-label">Tags</div>
            <p class="tag-editor__hint">
              Optional. Group and filter spend by project, client, team or user.
            </p>
            <TagEditor idPrefix="new-key-tags" onChange={setTagState} disabled={creating()} />
          </div>

          <div class="add-agent-toggles">
            <div class="model-params__group">
              <div class="modal-card__field-label add-agent-toggles__header">Settings</div>
              <div class="model-params__group-card">
                <div class="model-params__row">
                  <div class="model-params__row-text">
                    <div class="model-params__label-title">
                      <span>Autofix</span>
                    </div>
                    <div class="model-params__label-hint">
                      Repair eligible failing requests before falling back.
                    </div>
                  </div>
                  <div class="model-params__row-control">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autofixEnabled()}
                      aria-label="Autofix"
                      class="settings-switch"
                      classList={{ 'settings-switch--on': autofixEnabled() }}
                      disabled={creating()}
                      onClick={() => setAutofixEnabled(!autofixEnabled())}
                    >
                      <span class="settings-switch__track">
                        <span class="settings-switch__thumb" />
                      </span>
                    </button>
                  </div>
                </div>
                <div class="model-params__separator" />
                <div class="model-params__row">
                  <div class="model-params__row-text">
                    <div class="model-params__label-title">
                      <span>Enable logs</span>
                    </div>
                    <div class="model-params__label-hint">
                      See exactly what your agent sends on every attempt, and debug it faster.{' '}
                      {selfHosted.state === 'ready' &&
                        (selfHosted()
                          ? 'Logs stay in your own database.'
                          : 'Logs are stored in your Manifest workspace.')}
                    </div>
                  </div>
                  <div class="model-params__row-control">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={recordingEnabled()}
                      aria-label="Enable logs"
                      class="settings-switch"
                      classList={{ 'settings-switch--on': recordingEnabled() }}
                      disabled={creating()}
                      onClick={() => setRecordingEnabled(!recordingEnabled())}
                    >
                      <span class="settings-switch__track">
                        <span class="settings-switch__thumb" />
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <Show when={autofixEnabled()}>
            <p class="autofix-consent__legal add-agent-legal">
              By enabling Autofix, you agree to Manifest&apos;s{' '}
              <a href="https://manifest.build/terms" target="_blank" rel="noopener noreferrer">
                Terms
              </a>{' '}
              and{' '}
              <a href="https://manifest.build/privacy" target="_blank" rel="noopener noreferrer">
                Privacy Policy
              </a>
              .
            </p>
          </Show>

          <div class="modal-card__footer">
            <button
              class="btn btn--primary btn--sm"
              onClick={handleCreate}
              disabled={!name().trim() || !tagState().valid || creating()}
            >
              {creating() ? <span class="spinner" /> : 'Create'}
            </button>
          </div>
        </div>
      </div>
    </Show>
  );
};

export default AddAgentModal;
