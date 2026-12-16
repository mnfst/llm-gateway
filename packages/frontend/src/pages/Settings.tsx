import { Meta, Title } from '@solidjs/meta';
import { useLocation, useNavigate, useParams } from '@solidjs/router';
import {
  createEffect,
  createResource,
  createSignal,
  ErrorBoundary,
  on,
  Show,
  type Component,
} from 'solid-js';
import CopyButton from '../components/CopyButton.jsx';
import ErrorState from '../components/ErrorState.jsx';
import ConnectPlatformBlock from '../components/ConnectPlatformBlock.jsx';
import SettingsTagsSection from './SettingsTagsSection.jsx';
import SettingsAutofixSection from './SettingsAutofixSection.jsx';
import SettingsRecordingSection from './SettingsRecordingSection.jsx';
import { agentDisplayName } from '../services/agent-display-name.js';
import {
  deleteAgent,
  getAgentInfo,
  getAgentKey,
  renameAgent,
  rotateAgentKey,
} from '../services/api.js';
import { markAgentCreated } from '../services/recent-agents.js';
import { toast } from '../services/toast-store.js';

const Settings: Component = () => {
  const params = useParams<{ agentName: string }>();
  const navigate = useNavigate();
  const location = useLocation<{ newApiKey?: string }>();
  const agentName = () => decodeURIComponent(params.agentName);

  const [name, setName] = createSignal(agentName());
  // The router reuses this page when another key's settings open in-app.
  createEffect(on(agentName, (next) => setName(next), { defer: true }));
  const [saving, setSaving] = createSignal(false);
  const [showDeleteModal, setShowDeleteModal] = createSignal(false);
  const [deleteConfirmName, setDeleteConfirmName] = createSignal('');
  const [deleting, setDeleting] = createSignal(false);
  const [rotating, setRotating] = createSignal(false);
  const [rotatedKey, setRotatedKey] = createSignal<string | null>(
    (location.state as { newApiKey?: string } | undefined)?.newApiKey ?? null,
  );
  const [agentInfo, { refetch: refetchInfo }] = createResource(() => agentName(), getAgentInfo);
  const [apiKeyData, { refetch: refetchKey }] = createResource(() => agentName(), getAgentKey);

  const currentPlatform = () => agentInfo()?.agent_platform ?? null;

  const [keyRevealed, setKeyRevealed] = createSignal(false);
  const keyData = () => (apiKeyData.error ? undefined : apiKeyData());
  const fullKey = () => rotatedKey() ?? keyData()?.apiKey ?? null;

  const displayedKey = () => {
    const key = fullKey();
    if (!key) return `${keyData()?.keyPrefix ?? '...'}...`;
    return keyRevealed() ? key : `${keyData()?.keyPrefix ?? '...'}...`;
  };

  const handleDeleteAgent = async () => {
    if (deleteConfirmName() !== agentName() || deleting()) return;
    setDeleting(true);
    try {
      await deleteAgent(agentName());
      toast.success(`Key "${agentName()}" deleted`);
      navigate('/keys', { replace: true });
    } catch {
      setDeleting(false);
    }
  };

  const nameChanged = () => name().trim() !== agentName() && name().trim() !== '';

  const handleSaveName = async () => {
    if (!nameChanged()) return;
    setSaving(true);
    try {
      const result = await renameAgent(agentName(), name().trim());
      const slug = (result?.name as string) ?? name().trim();
      markAgentCreated(slug);
      window.location.replace(`/keys/${encodeURIComponent(slug)}/settings`);
    } catch {
      setName(agentName());
    } finally {
      setSaving(false);
    }
  };

  const handleRotate = async () => {
    setRotating(true);
    try {
      const result = await rotateAgentKey(agentName());
      setRotatedKey(result.apiKey);
      setKeyRevealed(true);
      toast.success('Secret rotated successfully');
      refetchKey();
    } catch {
      // error toast handled by fetchMutate
    } finally {
      setRotating(false);
    }
  };

  return (
    <div class="container--sm">
      <Title>{agentDisplayName() ?? agentName()} Settings - Manifest</Title>
      <Meta
        name="description"
        content={`Configure settings for ${agentDisplayName() ?? agentName()}.`}
      />
      <p style="color: hsl(var(--muted-foreground)); font-size: var(--font-size-sm); margin: 0 0 var(--gap-lg);">
        Rename your key, manage its secret, and connect a platform
      </p>

      {/* -- Key Name ------------------------------ */}
      <div class="settings-card">
        <div class="settings-card__row">
          <div class="settings-card__label">
            <span class="settings-card__label-title">Key name</span>
            <span class="settings-card__label-desc">
              The display name for this key across the dashboard.
            </span>
          </div>
          <div class="settings-card__control">
            <input
              class="settings-card__input"
              type="text"
              aria-label="Key name"
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
            />
          </div>
        </div>
        <div class="settings-card__footer">
          <button
            class="btn btn--primary btn--sm"
            onClick={handleSaveName}
            disabled={saving() || !nameChanged()}
          >
            {saving() ? (
              <>
                <span class="spinner" />
                <span class="sr-only">Saving...</span>
              </>
            ) : (
              'Save'
            )}
          </button>
        </div>
      </div>

      {/* -- Tags ---------------------------------- */}
      <SettingsTagsSection
        agentName={agentName}
        tags={() => agentInfo()?.tags}
        loaded={() =>
          (agentInfo.state === 'ready' || agentInfo.state === 'refreshing') &&
          agentInfo()?.agent_name === agentName()
        }
        onSaved={refetchInfo}
      />

      {/* -- Autofix ---------------------------------- */}
      <SettingsAutofixSection agentName={agentName} />

      {/* -- Message recording ------------------------- */}
      <SettingsRecordingSection agentName={agentName} />

      {/* -- Secret ------------------------------------ */}
      <ErrorBoundary
        fallback={(err, reset) => (
          <ErrorState
            error={err}
            title="Something went wrong"
            message="An error occurred."
            onRetry={reset}
          />
        )}
      >
        <h2 class="settings-section__title">Secret</h2>
        <div class="settings-card">
          <div class="settings-card__body">
            <span class="settings-card__label-title">Key secret</span>
            <span class="settings-card__label-desc" style="font-size: 14px;">
              This secret authenticates the requests sent with this key. Rotating it generates a new
              secret and immediately invalidates the current one.
            </span>
            <div class="settings-card__key-row">
              <code class="settings-card__key-value">{displayedKey()}</code>
              <div class="settings-card__key-actions">
                <Show when={fullKey()}>
                  <button
                    class="btn btn--ghost btn--sm"
                    onClick={() => setKeyRevealed(!keyRevealed())}
                    aria-label={keyRevealed() ? 'Hide API key' : 'Reveal API key'}
                    title={keyRevealed() ? 'Hide' : 'Reveal'}
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <Show
                        when={keyRevealed()}
                        fallback={
                          <>
                            <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
                            <circle cx="12" cy="12" r="3" />
                          </>
                        }
                      >
                        <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
                        <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
                        <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
                        <path d="m2 2 20 20" />
                      </Show>
                    </svg>
                  </button>
                </Show>
                <Show when={fullKey()}>
                  <CopyButton text={fullKey()!} />
                </Show>
              </div>
            </div>
          </div>
          <div class="settings-card__footer">
            <button class="btn btn--outline btn--sm" onClick={handleRotate} disabled={rotating()}>
              {rotating() ? (
                <>
                  <span class="spinner" />
                  <span class="sr-only">Rotating...</span>
                </>
              ) : (
                'Rotate secret'
              )}
            </button>
          </div>
        </div>

        {/* -- Connect a platform --------------------------- */}
        <Show when={apiKeyData.error}>
          <div style="background: hsl(var(--chart-5) / 0.1); border: 1px solid hsl(var(--chart-5) / 0.3); border-radius: var(--radius); padding: 10px 14px; margin-bottom: var(--gap-md); font-size: var(--font-size-sm);">
            Could not load your secret. Use <strong>Rotate secret</strong> above to generate a new
            one.
          </div>
        </Show>
        <Show when={agentInfo.state === 'ready' || agentInfo.state === 'refreshing'}>
          <ConnectPlatformBlock
            agentName={agentName()}
            apiKey={rotatedKey() ?? keyData()?.apiKey ?? null}
            platform={currentPlatform()}
            hideSecret
            keyPrefix={keyData()?.keyPrefix ?? null}
            variant="settings"
            onPlatformSaved={() => void refetchInfo()}
          />
        </Show>
      </ErrorBoundary>

      {/* -- Danger Zone -------------------------------- */}
      <h2 class="settings-section__title settings-section__title--danger">Danger zone</h2>
      <div class="settings-card settings-card--danger">
        <div class="settings-card__row">
          <div class="settings-card__label">
            <span class="settings-card__label-title">Delete this key</span>
            <span class="settings-card__label-desc">
              Permanently delete this key, its secret, and all messages and analytics. This action
              cannot be undone.
            </span>
          </div>
          <div class="settings-card__control">
            <button
              class="btn btn--danger btn--sm"
              onClick={() => {
                setShowDeleteModal(true);
                setDeleteConfirmName('');
              }}
            >
              Delete key
            </button>
          </div>
        </div>
      </div>

      {/* -- Delete Modal ------------------------------ */}
      <Show when={showDeleteModal()}>
        <div
          class="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowDeleteModal(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setShowDeleteModal(false);
          }}
        >
          <div
            class="modal-card"
            style="max-width: 440px;"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-agent-modal-title"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
                e.preventDefault();
                handleDeleteAgent();
              }
            }}
          >
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--gap-lg);">
              <h3 id="delete-agent-modal-title" style="margin: 0; font-size: var(--font-size-lg);">
                Delete {agentName()}
              </h3>
              <button
                style="background: none; border: none; cursor: pointer; color: hsl(var(--muted-foreground)); padding: 4px;"
                onClick={() => setShowDeleteModal(false)}
                aria-label="Close"
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>
            <p style="font-size: var(--font-size-sm); color: hsl(var(--muted-foreground)); margin-bottom: var(--gap-md);">
              This will permanently delete the{' '}
              <strong style="color: hsl(var(--foreground));">{agentName()}</strong> key and all its
              data. This action cannot be undone.
            </p>
            <label
              for="delete-confirm-input"
              style="display: block; font-size: var(--font-size-sm); color: hsl(var(--foreground)); margin-bottom: var(--gap-sm);"
            >
              To confirm, type <strong>"{agentName()}"</strong> in the box below
            </label>
            <input
              ref={(el) => setTimeout(() => el.focus(), 200)}
              id="delete-confirm-input"
              class="auth-form__input"
              type="text"
              value={deleteConfirmName()}
              onInput={(e) => setDeleteConfirmName(e.currentTarget.value)}
              placeholder={agentName()}
              style="width: 100%; margin-bottom: var(--gap-lg);"
            />
            <button
              class="btn btn--danger btn--sm"
              style="width: 100%;"
              disabled={deleteConfirmName() !== agentName() || deleting()}
              onClick={handleDeleteAgent}
            >
              {deleting() ? (
                <>
                  <span class="spinner" />
                  <span class="sr-only">Deleting...</span>
                </>
              ) : (
                'Delete this key'
              )}
            </button>
          </div>
        </div>
      </Show>
    </div>
  );
};

export default Settings;
