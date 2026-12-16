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
import LabelEditor, { type LabelEditorState } from './LabelEditor.jsx';
import { createAgent } from '../services/api.js';
import { toast } from '../services/toast-store.js';
import { markAgentCreated } from '../services/recent-agents.js';
import { checkIsSelfHosted } from '../services/setup-status.js';
import { refreshAgents } from '../services/sse.js';
import {
  PLATFORM_LABELS,
  TOOL_LABEL_NAME,
  applyToolLabel,
  type AgentCategory,
  type AgentPlatform,
} from 'manifest-shared';

/**
 * "New key" modal extracted from Workspace so it can be reused by other
 * onboarding surfaces (e.g. an empty-state CTA or a deep-link).
 *
 * A key needs a name; its labels and its tool are optional and sit under a
 * closed "More options" disclosure, so a name and Enter create it. Picking a tool
 * adds the label tool: <platform> and, when the name is empty, names the key
 * after the tool. After creation the browser opens the key's page, whose
 * Connect a tool block shows the address and the secret.
 */
const AddAgentModal: Component<{ open: boolean; onClose: () => void }> = (props) => {
  const navigate = useNavigate();
  const [name, setName] = createSignal('');
  const [category, setCategory] = createSignal<AgentCategory | null>(null);
  const [platform, setPlatform] = createSignal<AgentPlatform | null>(null);
  const [creating, setCreating] = createSignal(false);
  // Both default ON — explicit so create always sends a choice rather than
  // relying on the server-side inherit path (which is OFF for Autofix on
  // self-hosted).
  const [autofixEnabled, setAutofixEnabled] = createSignal(true);
  const [recordingEnabled, setRecordingEnabled] = createSignal(true);
  // A new key starts with no label. The editor reports its labels and whether
  // every row is valid; an invalid row keeps Create disabled.
  const [labelState, setLabelState] = createSignal<LabelEditorState>({ labels: {}, valid: true });
  // The tool and the labels sit in a "More options" panel, closed by default:
  // a name alone creates the key. An invalid label row keeps the panel open,
  // because it is what keeps Create disabled.
  const [moreOpen, setMoreOpen] = createSignal(false);
  const moreVisible = () => moreOpen() || !labelState().valid;
  // Where the logs live depends on the deployment: self-hosted keeps them in
  // the operator's own database, cloud in the Manifest workspace.
  const [selfHosted] = createResource(checkIsSelfHosted);

  // Tracks whether the user dismissed the modal (overlay click / Escape) while a
  // create request was still in flight. A dismissed create must NOT run its
  // post-success side effects (toast, markAgentCreated) or navigate afterwards —
  // otherwise closing the modal mid-request still yanks the user to Routing once
  // the request resolves.
  let cancelled = false;
  // Monotonic id of the current create attempt. Each async hop re-checks the
  // token it started with, so a dismissed or superseded attempt drops its
  // result instead of acting on it.
  let attemptToken = 0;
  const beginAttempt = (): number => {
    cancelled = false;
    return ++attemptToken;
  };
  const isStale = (token: number): boolean => cancelled || token !== attemptToken;
  // Reopening invalidates whatever the previous session left in flight. The
  // success path closes the modal *before* awaiting the providers lookup, and
  // closing is not a dismissal — so a user who immediately reopens to add a
  // second key would otherwise be yanked to the first one the moment that
  // lookup lands, mid-typing.
  createEffect(() => {
    if (props.open) attemptToken++;
  });
  // If the component unmounts mid-request, treat it like a dismissal so we never
  // navigate from a disposed modal.
  onCleanup(() => {
    cancelled = true;
  });

  const dismiss = () => {
    cancelled = true;
    props.onClose();
    resetForm();
  };

  // Picking a tool names an unnamed key after it, and renames a key still
  // named after the previous pick.
  const handlePlatformChange = (next: AgentPlatform) => {
    const previous = platform();
    const current = name().trim();
    if (!current || (previous && current === PLATFORM_LABELS[previous])) {
      setName(PLATFORM_LABELS[next]);
    }
    setPlatform(next);
  };
  // A key that already holds 10 labels keeps its tool without the label
  // tool: <platform> (LEAD-D22), and the hint says so before the create.
  const toolLabel = () => applyToolLabel(labelState().labels, platform());
  const keyLabels = () => toolLabel().labels;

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
        ...(Object.keys(keyLabels()).length > 0 ? { labels: keyLabels() } : {}),
      });
      // Local creates do not wait for the asynchronous server-sent event. This
      // immediately reruns the sidebar's key-list resource with fresh data.
      refreshAgents();
      // The user dismissed the modal while the request was in flight — honour
      // that dismissal and skip every success side effect + the navigation.
      if (isStale(token)) return;
      toast.success(`Key "${agentName}" created`);
      if (result?.notice) toast.warning(result.notice);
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
    if (!name().trim() || !labelState().valid) return;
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
    setLabelState({ labels: {}, valid: true });
    setMoreOpen(false);
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    // A combobox that picks a suggestion on Enter prevents the default: that
    // Enter chooses a label, it does not submit the dialog.
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && !e.defaultPrevented) {
      handleCreate();
    }
    if (e.key === 'Escape') dismiss();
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
            Name your key to start tracking its LLM usage, costs, and messages in real time.
          </p>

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

          <div class="add-agent-more">
            <button
              type="button"
              class="add-agent-more__toggle"
              aria-expanded={moreVisible()}
              aria-controls="add-agent-more-panel"
              onClick={() => setMoreOpen(!moreVisible())}
            >
              <svg
                class="add-agent-more__chevron"
                classList={{ 'add-agent-more__chevron--open': moreVisible() }}
                xmlns="http://www.w3.org/2000/svg"
                width="10"
                height="10"
                fill="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path d="m18.57 11.18-10-7c-.3-.21-.7-.24-1.04-.07-.33.17-.54.51-.54.89v14c0 .37.21.71.54.89.15.08.3.11.46.11.2 0 .4-.06.57-.18l10-7a.997.997 0 0 0 0-1.64Z" />
              </svg>
              More options
            </button>
            {/* The panel stays mounted while closed, so a tool or labels picked
                before closing it are still sent. */}
            <div id="add-agent-more-panel" class="add-agent-more__panel" hidden={!moreVisible()}>
              <div class="modal-card__field-label">Tool (optional)</div>
              <p class="label-editor__hint">You can also pick it later on the key&apos;s page.</p>
              <div class="agent-type-select-row">
                <AgentTypeSelect
                  category={category()}
                  platform={platform()}
                  onCategoryChange={setCategory}
                  onPlatformChange={handlePlatformChange}
                  disabled={creating()}
                />
              </div>

              <div class="add-agent-labels">
                <div class="modal-card__field-label">Labels</div>
                <p class="label-editor__hint">
                  Optional. Group and filter spend by project, client, team or user.
                </p>
                <LabelEditor
                  idPrefix="new-key-labels"
                  onChange={setLabelState}
                  disabled={creating()}
                />
                <Show when={platform() && !Object.hasOwn(labelState().labels, TOOL_LABEL_NAME)}>
                  <p class="label-editor__hint" data-testid="new-key-tool-label">
                    {toolLabel().notice ??
                      `The key also gets the label ${TOOL_LABEL_NAME}: ${platform()}.`}
                  </p>
                </Show>
              </div>
            </div>
          </div>

          <div class="add-agent-toggles">
            <div class="model-params__group">
              {/* Same label treatment as the Type / Key name field labels,
                  not the larger Model-params group header. */}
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
              disabled={!name().trim() || !labelState().valid || creating()}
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
