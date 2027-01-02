import { createSignal, For, Show, type Component } from 'solid-js';
import type { AgentMcpServer } from 'manifest-shared';
import { setAgentMcpServer, type McpAccessBody } from '../services/api/mcp-servers.js';
import { toolCountLabel } from './McpServerResult.jsx';

interface Props {
  agentName: string;
  server: AgentMcpServer;
  onChange: (server: AgentMcpServer) => void;
}

/**
 * The tool list to save when one tool is ticked or unticked. Everything ticked
 * goes back to null, which also covers the tools the server adds later. A name
 * the server no longer lists stays, in case the tool comes back.
 */
export function nextAllowedTools(
  server: Pick<AgentMcpServer, 'tools' | 'allowed_tools'>,
  tool: string,
  on: boolean,
): string[] | null {
  const all = server.tools.map(({ name }) => name);
  const allowed = new Set(server.allowed_tools ?? all);
  if (on) allowed.add(tool);
  else allowed.delete(tool);
  return all.every((name) => allowed.has(name)) ? null : [...allowed];
}

/** One MCP server on a key's tab: its switch, and its tools to untick once it is on. */
const AgentMcpServerCard: Component<Props> = (props) => {
  const [busy, setBusy] = createSignal(false);
  const allowed = (tool: string) => props.server.allowed_tools?.includes(tool) ?? true;
  const allowedCount = () => props.server.tools.filter(({ name }) => allowed(name)).length;

  const save = async (body: McpAccessBody) => {
    setBusy(true);
    try {
      props.onChange(await setAgentMcpServer(props.agentName, props.server.id, body));
    } catch {
      // fetchMutate already shows the error.
    } finally {
      setBusy(false);
    }
  };

  const summary = () => {
    const total = toolCountLabel(props.server.tool_count);
    if (!props.server.enabled) return total;
    return props.server.allowed_tools
      ? `${allowedCount()} of ${total} on. Tools the server adds later stay off.`
      : `${total}, all on, with the ones the server adds later.`;
  };

  return (
    <div class="settings-card mcp-access" data-testid={`mcp-server-${props.server.slug}`}>
      <div class="settings-card__row">
        <div class="settings-card__label">
          <span class="settings-card__label-title">{props.server.name}</span>
          <span class="settings-card__label-desc">{summary()}</span>
          <Show when={props.server.last_error}>
            <span class="mcp-server__error">{props.server.last_error}</span>
          </Show>
        </div>
        <div class="settings-card__control settings-card__control--end">
          <button
            type="button"
            role="switch"
            aria-checked={props.server.enabled}
            aria-label={`Use ${props.server.name} on this key`}
            class="settings-switch"
            classList={{ 'settings-switch--on': props.server.enabled }}
            disabled={busy()}
            onClick={() => void save({ enabled: !props.server.enabled })}
          >
            <span class="settings-switch__track">
              <span class="settings-switch__thumb" />
            </span>
          </button>
        </div>
      </div>
      <Show when={props.server.enabled && props.server.tools.length > 0}>
        <ul class="mcp-access__tools" aria-label={`Tools of ${props.server.name}`}>
          <For each={props.server.tools}>
            {(tool) => (
              <li>
                <label class="mcp-access__tool">
                  <input
                    type="checkbox"
                    checked={allowed(tool.name)}
                    disabled={busy()}
                    onChange={(e) => {
                      const on = e.currentTarget.checked;
                      // The box follows what is saved, not the click: a failed save leaves it.
                      e.currentTarget.checked = allowed(tool.name);
                      void save({ allowed_tools: nextAllowedTools(props.server, tool.name, on) });
                    }}
                  />
                  <span class="mcp-access__tool-text">
                    <code>{tool.exposed_name}</code>
                    <Show when={tool.description}>
                      <span class="mcp-tool__desc">{tool.description}</span>
                    </Show>
                  </span>
                </label>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  );
};

export default AgentMcpServerCard;
