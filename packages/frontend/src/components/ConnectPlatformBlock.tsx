import { createEffect, createResource, createSignal, on, Show, type Component } from 'solid-js';
import {
  AGENT_PLATFORMS,
  PLATFORM_LABELS,
  categoryForPlatform,
  platformIcon,
  type AgentPlatform,
} from 'manifest-shared';
import CopyButton from './CopyButton.jsx';
import Select from './Select.jsx';
import SetupStepAddProvider from './SetupStepAddProvider.jsx';
import { getAgentKey, updateAgent } from '../services/api.js';
import { installOrigin } from '../services/install-endpoints.js';
import { setAgentPlatform } from '../services/agent-platform-store.js';
import { toast } from '../services/toast-store.js';
import { agentInstructions, ANY_PLATFORM_SENTENCE } from '../services/agent-instructions.js';
import { copyText } from '../services/clipboard.js';

interface Props {
  agentName: string;
  /** The secret when the page already holds it; otherwise the block reads it. */
  apiKey?: string | null;
  /** The key's saved platform, or null when it has none. */
  platform: string | null;
  /** Show the secret as its prefix only (the full value is still copied). */
  hideSecret?: boolean;
  /** The secret's stored prefix, when the page already read it. */
  keyPrefix?: string | null;
  /**
   * `settings`: a section of the key's Settings page, titled like the other
   * sections (title above a card). Default: a standalone panel.
   */
  variant?: 'panel' | 'settings';
  /** Called once a platform is saved on the key. */
  onPlatformSaved?: (platform: AgentPlatform) => void;
}

const isPlatform = (value: string | null | undefined): value is AgentPlatform =>
  !!value && (AGENT_PLATFORMS as readonly string[]).includes(value);

/**
 * "Connect a platform": the proxy address and the secret, which any
 * OpenAI-compatible platform needs, and an optional platform selector that
 * shows the steps of one platform with both values filled in. Picking a
 * platform saves it on a key that has none; on a key that has one, a button
 * offers to switch.
 */
const ConnectPlatformBlock: Component<Props> = (props) => {
  // Tagged with its key: another key never shows the previous key's secret.
  const [keyResource] = createResource(
    () => (props.apiKey === undefined ? props.agentName : false),
    async (name) => ({ ...(await getAgentKey(name)), name }),
  );
  const keyData = () => {
    const data = keyResource.error ? undefined : keyResource();
    return data?.name === props.agentName ? data : undefined;
  };
  const [picked, setPicked] = createSignal<AgentPlatform | null>(null);
  const [saving, setSaving] = createSignal(false);
  // A platform picked for one key is not picked for the next one the page shows.
  createEffect(
    on(
      () => props.agentName,
      () => setPicked(null),
      { defer: true },
    ),
  );

  const baseUrl = () => `${installOrigin()}/v1`;
  const secret = () => (props.apiKey !== undefined ? props.apiKey : (keyData()?.apiKey ?? null));
  // The stored prefix is the secret's first 12 characters (hash.util keyPrefix),
  // so a secret handed in by the page gives the platform steps their masked form.
  const keyPrefix = () => props.keyPrefix ?? keyData()?.keyPrefix ?? secret()?.slice(0, 12) ?? null;
  const savedPlatform = () => (isPlatform(props.platform) ? props.platform : null);
  const shownPlatform = () => picked() ?? savedPlatform();
  const shownSecret = () => {
    const value = secret();
    if (!value) return keyPrefix() ? `${keyPrefix()}...` : '...';
    return props.hideSecret ? `${keyPrefix()}...` : value;
  };

  const savePlatform = async (platform: AgentPlatform) => {
    setSaving(true);
    try {
      const category = categoryForPlatform(platform);
      await updateAgent(props.agentName, {
        agent_platform: platform,
        ...(category ? { agent_category: category } : {}),
      });
      setAgentPlatform(platform, category);
      toast.success(`${PLATFORM_LABELS[platform]} saved as this key's platform`);
      props.onPlatformSaved?.(platform);
    } catch {
      // error toast already shown by fetchMutate. The pick was not saved, so the
      // picker falls back to the key's saved platform.
      if (picked() === platform) setPicked(null);
    } finally {
      setSaving(false);
    }
  };

  const handlePick = (value: string) => {
    const platform = isPlatform(value) ? value : null;
    setPicked(platform);
    if (platform && !savedPlatform()) void savePlatform(platform);
  };

  const platformOptions = () => [
    { label: 'Pick a platform', value: '' },
    ...AGENT_PLATFORMS.map((platform) => {
      const icon = platformIcon(platform, categoryForPlatform(platform));
      return {
        label: PLATFORM_LABELS[platform],
        value: platform,
        icon: icon ? (
          <img src={icon} alt="" width="14" height="14" class="platform-icon" />
        ) : undefined,
      };
    }),
  ];

  const copyInstructions = async () => {
    const value = secret();
    if (!value) return;
    try {
      await copyText(agentInstructions(baseUrl(), value, shownPlatform()));
      toast.success('Instructions copied');
    } catch {
      toast.error('Could not copy the instructions');
    }
  };

  return (
    <>
      <Show when={props.variant === 'settings'}>
        <h2 class="settings-section__title" id={`connect-platform-title-${props.agentName}`}>
          Connect a platform
        </h2>
      </Show>
      <section
        class="connect-platform"
        classList={{ 'connect-platform--settings': props.variant === 'settings' }}
        aria-labelledby={`connect-platform-title-${props.agentName}`}
      >
        <Show when={props.variant !== 'settings'}>
          <h2 class="connect-platform__title" id={`connect-platform-title-${props.agentName}`}>
            Connect a platform
          </h2>
        </Show>
        <p class="connect-platform__desc">{ANY_PLATFORM_SENTENCE}</p>

        <div class="connect-platform__values">
          <div class="connect-platform__value">
            <span class="connect-platform__value-tag">Proxy address</span>
            <div class="settings-card__key-row">
              <code class="settings-card__key-value">{baseUrl()}</code>
              <div class="settings-card__key-actions">
                <CopyButton text={baseUrl()} />
              </div>
            </div>
          </div>
          <div class="connect-platform__value">
            <span class="connect-platform__value-tag">Secret</span>
            <div class="settings-card__key-row">
              <code class="settings-card__key-value" data-testid="connect-platform-secret">
                {shownSecret()}
              </code>
              <Show when={secret()}>
                <div class="settings-card__key-actions">
                  <CopyButton text={secret()!} />
                </div>
              </Show>
            </div>
          </div>
        </div>

        <div class="connect-platform__actions">
          <span class="connect-platform__value-tag" aria-hidden="true">
            Platform (optional)
          </span>
          <div class="connect-platform__select">
            <Select
              value={shownPlatform() ?? ''}
              onChange={handlePick}
              options={platformOptions()}
              label="Platform (optional)"
              disabled={saving()}
              portal
            />
          </div>
          <button
            type="button"
            class="btn btn--outline btn--sm"
            disabled={!secret()}
            onClick={() => void copyInstructions()}
          >
            Copy instructions for my agent
          </button>
        </div>

        <Show when={picked() && savedPlatform() && picked() !== savedPlatform()}>
          <p class="connect-platform__switch">
            This key is set up for {PLATFORM_LABELS[savedPlatform()!]}.{' '}
            <button
              type="button"
              class="btn btn--ghost btn--sm"
              disabled={saving()}
              onClick={() => void savePlatform(picked()!)}
            >
              Use {PLATFORM_LABELS[picked()!]} instead
            </button>
          </p>
        </Show>

        <Show when={shownPlatform()}>
          <div class="connect-platform__steps">
            <SetupStepAddProvider
              apiKey={secret()}
              keyPrefix={keyPrefix()}
              baseUrl={baseUrl()}
              hideFullKey={props.hideSecret}
              platform={shownPlatform()}
              agentName={props.agentName}
            />
          </div>
        </Show>
      </section>
    </>
  );
};

export default ConnectPlatformBlock;
