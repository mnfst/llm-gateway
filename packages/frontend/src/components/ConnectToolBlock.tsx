import { createResource, createSignal, For, Show, type Component } from 'solid-js';
import {
  AGENT_PLATFORMS,
  PLATFORM_LABELS,
  categoryForPlatform,
  type AgentPlatform,
} from 'manifest-shared';
import CopyButton from './CopyButton.jsx';
import SetupStepAddProvider from './SetupStepAddProvider.jsx';
import { getAgentKey, updateAgent } from '../services/api.js';
import { installOrigin } from '../services/install-endpoints.js';
import { setAgentPlatform } from '../services/agent-platform-store.js';
import { toast } from '../services/toast-store.js';
import { agentInstructions, ANY_TOOL_SENTENCE } from '../services/agent-instructions.js';

interface Props {
  agentName: string;
  /** The secret when the page already holds it; otherwise the block reads it. */
  apiKey?: string | null;
  /** The key's saved tool, or null when it has none. */
  platform: string | null;
  /** Show the secret as its prefix only (the full value is still copied). */
  hideSecret?: boolean;
  /** Called once a tool is saved on the key. */
  onToolSaved?: (platform: AgentPlatform) => void;
}

const isPlatform = (value: string | null | undefined): value is AgentPlatform =>
  !!value && (AGENT_PLATFORMS as readonly string[]).includes(value);

/**
 * "Connect a tool": the proxy address and the secret, which any
 * OpenAI-compatible tool needs, and an optional tool selector that shows the
 * steps of one tool with both values filled in. Picking a tool saves it on a
 * key that has none (the key then carries tool: <platform>); on a key that
 * has one, a button offers to switch.
 */
const ConnectToolBlock: Component<Props> = (props) => {
  const [keyData] = createResource(
    () => (props.apiKey === undefined ? props.agentName : false),
    (name) => getAgentKey(name),
  );
  const [picked, setPicked] = createSignal<AgentPlatform | null>(null);
  const [saving, setSaving] = createSignal(false);

  const baseUrl = () => `${installOrigin()}/v1`;
  const secret = () =>
    props.apiKey !== undefined ? props.apiKey : keyData.error ? null : (keyData()?.apiKey ?? null);
  // The stored prefix is the secret's first 12 characters (hash.util keyPrefix),
  // so a secret handed in by the page gives the tool steps their masked form.
  const keyPrefix = () =>
    (keyData.error ? null : keyData()?.keyPrefix) ?? secret()?.slice(0, 12) ?? null;
  const savedPlatform = () => (isPlatform(props.platform) ? props.platform : null);
  const tool = () => picked() ?? savedPlatform();
  const shownSecret = () => {
    const value = secret();
    if (!value) return keyPrefix() ? `${keyPrefix()}...` : '...';
    return props.hideSecret ? `${keyPrefix()}...` : value;
  };

  const saveTool = async (platform: AgentPlatform) => {
    setSaving(true);
    try {
      const category = categoryForPlatform(platform);
      const saved = await updateAgent(props.agentName, {
        agent_platform: platform,
        ...(category ? { agent_category: category } : {}),
      });
      setAgentPlatform(platform, category);
      toast.success(`${PLATFORM_LABELS[platform]} saved as this key's tool`);
      // A key that already holds 10 labels keeps the tool without the label
      // tool: <platform> (LEAD-D22). The API's sentence says so.
      if (typeof saved?.['notice'] === 'string') toast.warning(saved['notice']);
      props.onToolSaved?.(platform);
    } catch {
      // error toast already shown by fetchMutate
    } finally {
      setSaving(false);
    }
  };

  const handlePick = (value: string) => {
    const platform = isPlatform(value) ? value : null;
    setPicked(platform);
    if (platform && !savedPlatform()) void saveTool(platform);
  };

  const copyInstructions = async () => {
    const value = secret();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(agentInstructions(baseUrl(), value, tool()));
      toast.success('Instructions copied');
    } catch {
      toast.error('Could not copy the instructions');
    }
  };

  return (
    <section class="connect-tool" aria-labelledby={`connect-tool-title-${props.agentName}`}>
      <h2 class="connect-tool__title" id={`connect-tool-title-${props.agentName}`}>
        Connect a tool
      </h2>
      <p class="connect-tool__desc">{ANY_TOOL_SENTENCE}</p>

      <div class="connect-tool__values">
        <div class="connect-tool__value">
          <span class="connect-tool__value-label">Proxy address</span>
          <div class="settings-card__key-row">
            <code class="settings-card__key-value">{baseUrl()}</code>
            <div class="settings-card__key-actions">
              <CopyButton text={baseUrl()} />
            </div>
          </div>
        </div>
        <div class="connect-tool__value">
          <span class="connect-tool__value-label">Secret</span>
          <div class="settings-card__key-row">
            <code class="settings-card__key-value" data-testid="connect-tool-secret">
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

      <div class="connect-tool__actions">
        <label class="connect-tool__value-label" for={`connect-tool-select-${props.agentName}`}>
          Tool (optional)
        </label>
        <select
          id={`connect-tool-select-${props.agentName}`}
          class="connect-tool__select"
          value={tool() ?? ''}
          disabled={saving()}
          onChange={(e) => handlePick(e.currentTarget.value)}
        >
          <option value="">Pick a tool</option>
          <For each={[...AGENT_PLATFORMS]}>
            {(platform) => <option value={platform}>{PLATFORM_LABELS[platform]}</option>}
          </For>
        </select>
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
        <p class="connect-tool__switch">
          This key is set up for {PLATFORM_LABELS[savedPlatform()!]}.{' '}
          <button
            type="button"
            class="btn btn--ghost btn--sm"
            disabled={saving()}
            onClick={() => void saveTool(picked()!)}
          >
            Use {PLATFORM_LABELS[picked()!]} instead
          </button>
        </p>
      </Show>

      <Show when={tool()}>
        <div class="connect-tool__steps">
          <SetupStepAddProvider
            apiKey={secret()}
            keyPrefix={keyPrefix()}
            baseUrl={baseUrl()}
            hideFullKey={props.hideSecret}
            platform={tool()}
            agentName={props.agentName}
          />
        </div>
      </Show>
    </section>
  );
};

export default ConnectToolBlock;
