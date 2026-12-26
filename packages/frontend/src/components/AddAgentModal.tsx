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
import AddAgentSettings from './AddAgentSettings.jsx';
import TagEditor, { type TagEditorState } from './TagEditor.jsx';
import { createAgent } from '../services/api.js';
import { toast } from '../services/toast-store.js';
import { markAgentCreated } from '../services/recent-agents.js';
import { checkIsSelfHosted } from '../services/setup-status.js';
import { refreshAgents } from '../services/sse.js';
import { createTakenKeyNames, uniqueKeyName } from '../services/key-name.js';
import { useFocusTrap } from '../services/use-focus-trap.js';
import { PLATFORM_LABELS, type AgentCategory, type AgentPlatform } from 'manifest-shared';

/**
 * The "New key" dialog. A key needs a name; its platform is optional and comes
 * second. Tags and the Autofix and logs switches sit in a closed "Advanced
 * settings" section. After creation the browser opens the key's page (Connect a
 * platform block).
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
  // The section stays open while a tag row is invalid: a disabled Create
  // button always has its cause on screen.
  const [advancedChosen, setAdvancedChosen] = createSignal(false);
  const advancedOpen = () => advancedChosen() || !tagState().valid;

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

  // Picking a platform names a key that has no name yet ("Claude Code 2" when
  // "Claude Code" is taken), and renames a key still named by the previous pick.
  // A name the user typed is never replaced.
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
    setAdvancedChosen(false);
    setAutoName('');
  };

  // Focus moves to the name field on open and back to the opener on close.
  let card: HTMLDivElement | undefined;
  let nameInput: HTMLInputElement | undefined;
  useFocusTrap(
    () => props.open,
    () => card,
    { initialFocus: () => nameInput },
  );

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
          ref={card}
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

          <label class="modal-card__field-label" for="agent-name-input">
            Key name
          </label>
          <input
            ref={nameInput}
            id="agent-name-input"
            class="modal-card__input modal-card__input--lg"
            type="text"
            placeholder="e.g. My App"
            value={name()}
            onInput={(e) => setName(e.currentTarget.value)}
            disabled={creating()}
          />

          <div class="add-agent-platform">
            <label class="modal-card__field-label" for="new-key-platform">
              Platform
            </label>
            <p class="tag-editor__hint">Optional. Shows the setup steps for this platform.</p>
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

          <button
            type="button"
            class="add-agent-advanced__toggle"
            aria-expanded={advancedOpen()}
            aria-controls="add-agent-advanced"
            onClick={() => setAdvancedChosen(!advancedOpen())}
          >
            <svg
              class="add-agent-advanced__caret"
              classList={{ 'add-agent-advanced__caret--open': advancedOpen() }}
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="m9 18 6-6-6-6" />
            </svg>
            Advanced settings
          </button>

          {/* Hidden, not unmounted: the tag rows survive a close. */}
          <div id="add-agent-advanced" class="add-agent-advanced" hidden={!advancedOpen()}>
            <div class="add-agent-tags">
              <div class="modal-card__field-label">Tags</div>
              <p class="tag-editor__hint">
                Optional. Tags let you see the total cost of all keys of one project, client or
                team.
              </p>
              <TagEditor
                idPrefix="new-key-tags"
                onChange={setTagState}
                disabled={creating()}
                namePlaceholder="e.g. project"
                valuePlaceholder="e.g. website"
              />
            </div>

            <AddAgentSettings
              autofix={autofixEnabled()}
              recording={recordingEnabled()}
              disabled={creating()}
              selfHosted={selfHosted.state === 'ready' ? selfHosted() : undefined}
              onAutofixChange={setAutofixEnabled}
              onRecordingChange={setRecordingEnabled}
            />
          </div>

          {/* Outside the section on purpose: this line is the consent act, so it
              stays on screen while the Autofix switch is folded away. */}
          <Show when={autofixEnabled()}>
            <p class="autofix-consent__legal add-agent-legal">
              Autofix is on. By enabling Autofix, you agree to Manifest&apos;s{' '}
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
