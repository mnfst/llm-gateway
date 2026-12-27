import { createEffect, createResource, createSignal, on, Show, type Component } from 'solid-js';
import { PLATFORM_LABELS } from 'manifest-shared';
import CopyButton from './CopyButton.jsx';
import SetupStepAddProvider from './SetupStepAddProvider.jsx';
import { getAgentKey } from '../services/api.js';
import { installOrigin } from '../services/install-endpoints.js';
import { toast } from '../services/toast-store.js';
import { isPlatform } from './PlatformTagRow.jsx';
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
   * sections (title above a card). `plain`: the content alone, with no title,
   * sentence or card, for a dialog that brings its own. Default: a standalone
   * panel.
   */
  variant?: 'panel' | 'settings' | 'plain';
}

/**
 * "Connect a platform": the gateway URL and the API key, each with its own
 * copy button, then the "Agent instructions" card. The card copies a text an AI
 * agent can act on, and shows that text on request. The text is written for the
 * key's platform, which is chosen elsewhere (the New key dialog, the platform
 * row of the key's Settings): this block never asks for it. The steps a person
 * follows by hand sit behind a small "Set up manually" link.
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
  const [textShown, setTextShown] = createSignal(false);
  const [manualShown, setManualShown] = createSignal(false);
  // The next key the page shows starts with both sections closed.
  createEffect(
    on(
      () => props.agentName,
      () => {
        setTextShown(false);
        setManualShown(false);
      },
      { defer: true },
    ),
  );

  const baseUrl = () => `${installOrigin()}/v1`;
  const secret = () => (props.apiKey !== undefined ? props.apiKey : (keyData()?.apiKey ?? null));
  // The stored prefix is the secret's first 12 characters (hash.util keyPrefix),
  // so a secret handed in by the page gives the platform steps their masked form.
  const keyPrefix = () => props.keyPrefix ?? keyData()?.keyPrefix ?? secret()?.slice(0, 12) ?? null;
  const shownPlatform = () => (isPlatform(props.platform) ? props.platform : null);
  const shownSecret = () => {
    const value = secret();
    if (!value) return keyPrefix() ? `${keyPrefix()}...` : '...';
    return props.hideSecret ? `${keyPrefix()}...` : value;
  };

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
  // The text on screen never shows more of the key than the row above it.
  const shownInstructions = () => agentInstructions(baseUrl(), shownSecret(), shownPlatform());
  const textId = () => `connect-platform-text-${props.agentName}`;
  const manualId = () => `connect-platform-manual-${props.agentName}`;

  return (
    <>
      <Show when={props.variant === 'settings'}>
        <h2 class="settings-section__title" id={`connect-platform-title-${props.agentName}`}>
          Connect a platform
        </h2>
      </Show>
      <section
        class="connect-platform"
        classList={{
          'connect-platform--settings': props.variant === 'settings',
          'connect-platform--plain': props.variant === 'plain',
        }}
        aria-labelledby={
          props.variant === 'plain' ? undefined : `connect-platform-title-${props.agentName}`
        }
        aria-label={props.variant === 'plain' ? 'Connect a platform' : undefined}
      >
        <Show when={props.variant !== 'settings' && props.variant !== 'plain'}>
          <h2 class="connect-platform__title" id={`connect-platform-title-${props.agentName}`}>
            Connect a platform
          </h2>
        </Show>
        <Show when={props.variant !== 'plain'}>
          <p class="connect-platform__desc">{ANY_PLATFORM_SENTENCE}</p>
        </Show>

        <div class="connect-platform__values">
          <div class="connect-platform__value">
            <span class="connect-platform__value-tag">Gateway URL</span>
            <div class="settings-card__key-row">
              <code class="settings-card__key-value">{baseUrl()}</code>
              <div class="settings-card__key-actions">
                <CopyButton text={baseUrl()} label="Copy URL" />
              </div>
            </div>
          </div>
          <div class="connect-platform__value">
            <span class="connect-platform__value-tag">API key</span>
            <div class="settings-card__key-row">
              <code class="settings-card__key-value" data-testid="connect-platform-secret">
                {shownSecret()}
              </code>
              <Show when={secret()}>
                <div class="settings-card__key-actions">
                  <CopyButton text={secret()!} label="Copy key" />
                </div>
              </Show>
            </div>
          </div>
        </div>

        <div class="connect-platform__agent">
          <div class="connect-platform__agent-row">
            <div class="connect-platform__agent-head">
              <span class="connect-platform__agent-title">
                Agent instructions
                <img
                  src="/icons/providers/openai.svg"
                  alt="OpenAI compatible"
                  title="OpenAI compatible"
                  width="16"
                  height="16"
                  class="platform-icon"
                />
                <img
                  src="/icons/providers/anthropic.svg"
                  alt="Anthropic compatible"
                  title="Anthropic compatible"
                  width="16"
                  height="16"
                  class="platform-icon"
                />
              </span>
              <span class="connect-platform__agent-hint">
                <Show when={shownPlatform()}>
                  Written for {PLATFORM_LABELS[shownPlatform()!]}.{' '}
                </Show>
                Paste them into your agent. It does the setup.
              </span>
            </div>
            <div class="connect-platform__agent-actions">
              <button
                type="button"
                class="btn btn--primary btn--sm"
                disabled={!secret()}
                onClick={() => void copyInstructions()}
              >
                Copy instructions
              </button>
              <button
                type="button"
                class="btn btn--outline btn--sm"
                aria-expanded={textShown()}
                aria-controls={textId()}
                onClick={() => setTextShown(!textShown())}
              >
                {textShown() ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>
          <Show when={textShown()}>
            <pre
              id={textId()}
              class="connect-platform__agent-text"
              data-testid="connect-platform-text"
            >
              {shownInstructions()}
            </pre>
          </Show>
        </div>

        <Show when={shownPlatform()}>
          <button
            type="button"
            class="connect-platform__manual-link"
            aria-expanded={manualShown()}
            aria-controls={manualId()}
            onClick={() => setManualShown(!manualShown())}
          >
            {manualShown() ? 'Hide the manual setup' : 'Set up manually'}
          </button>
          <Show when={manualShown()}>
            <div class="connect-platform__steps" id={manualId()}>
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
        </Show>
      </section>
    </>
  );
};

export default ConnectPlatformBlock;
