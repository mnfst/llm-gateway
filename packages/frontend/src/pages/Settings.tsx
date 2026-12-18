import { Meta, Title } from '@solidjs/meta';
import { useLocation, useParams } from '@solidjs/router';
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
import SettingsDangerZone from './SettingsDangerZone.jsx';
import { agentDisplayName } from '../services/agent-display-name.js';
import { getAgentInfo, getAgentKey, renameAgent, rotateAgentKey } from '../services/api.js';
import { markAgentCreated } from '../services/recent-agents.js';
import { agentPing } from '../services/sse.js';
import { toast } from '../services/toast-store.js';

const Settings: Component = () => {
  const params = useParams<{ agentName: string }>();
  const location = useLocation<{ newApiKey?: string }>();
  const agentName = () => decodeURIComponent(params.agentName);

  const [name, setName] = createSignal(agentName());
  const [saving, setSaving] = createSignal(false);
  const [rotating, setRotating] = createSignal(false);
  const [rotatedKey, setRotatedKey] = createSignal<string | null>(
    (location.state as { newApiKey?: string } | undefined)?.newApiKey ?? null,
  );
  // agentPing refetches the details when the key changes elsewhere (another
  // tab, the CLI, MCP), so the Tags section never saves over newer tags.
  const [agentInfo, { refetch: refetchInfo }] = createResource(
    () => ({ name: agentName(), ping: agentPing() }),
    ({ name: key }) => getAgentInfo(key),
  );
  // Tagged with its key: the previous key's secret never shows while the next one loads.
  const [apiKeyData, { refetch: refetchKey }] = createResource(
    () => agentName(),
    async (key) => ({ ...(await getAgentKey(key)), key }),
  );
  const infoLoaded = () =>
    (agentInfo.state === 'ready' || agentInfo.state === 'refreshing') &&
    agentInfo()?.agent_name === agentName();
  const currentPlatform = () => (infoLoaded() ? (agentInfo()?.agent_platform ?? null) : null);

  const [keyRevealed, setKeyRevealed] = createSignal(false);
  const keyData = () => {
    const data = apiKeyData.error ? undefined : apiKeyData();
    return data?.key === agentName() ? data : undefined;
  };

  // A rename reloads the page on the new URL: unsaved tag edits would be lost.
  const [tagsDirty, setTagsDirty] = createSignal(false);

  // The router reuses this page when another key's settings open in-app:
  // nothing of the previous key (name, rotated secret, reveal, tag edits) stays.
  createEffect(
    on(
      agentName,
      (next) => {
        setName(next);
        setTagsDirty(false);
        setRotatedKey(null);
        setKeyRevealed(false);
      },
      { defer: true },
    ),
  );
  const fullKey = () => rotatedKey() ?? keyData()?.apiKey ?? null;

  const displayedKey = () => {
    const key = fullKey();
    if (!key) return `${keyData()?.keyPrefix ?? '...'}...`;
    return keyRevealed() ? key : `${keyData()?.keyPrefix ?? '...'}...`;
  };

  const nameChanged = () => name().trim() !== agentName() && name().trim() !== '';

  const handleSaveName = async () => {
    if (!nameChanged() || tagsDirty()) return;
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
    const key = agentName();
    setRotating(true);
    try {
      const result = await rotateAgentKey(key);
      // A late answer for a key the user already left is not this key's secret.
      if (agentName() !== key) return;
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
          <Show when={tagsDirty() && nameChanged()}>
            <span
              class="settings-card__label-desc"
              id="rename-blocked-hint"
              style="align-self: center; margin: 0 auto 0 0; padding-right: var(--gap-sm);"
            >
              Save or discard your tag changes first.
            </span>
          </Show>
          <button
            class="btn btn--primary btn--sm"
            onClick={handleSaveName}
            disabled={saving() || !nameChanged() || tagsDirty()}
            aria-describedby={tagsDirty() && nameChanged() ? 'rename-blocked-hint' : undefined}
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
        loaded={infoLoaded}
        platform={currentPlatform}
        onPlatformSaved={() => void refetchInfo()}
        onSaved={refetchInfo}
        onDirtyChange={setTagsDirty}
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
        <Show when={infoLoaded()}>
          <ConnectPlatformBlock
            agentName={agentName()}
            apiKey={rotatedKey() ?? keyData()?.apiKey ?? null}
            platform={currentPlatform()}
            hideSecret
            keyPrefix={keyData()?.keyPrefix ?? null}
            variant="settings"
          />
        </Show>
      </ErrorBoundary>

      {/* -- Danger Zone -------------------------------- */}
      <SettingsDangerZone agentName={agentName} />
    </div>
  );
};

export default Settings;
