import { createMemo, createResource, createSignal, For, type Component } from 'solid-js';
import { getAgentKey } from '../services/api.js';
import { gatewayClientSetups, mcpGatewayEndpoint } from '../services/mcp-gateway-setup.js';
import CodeBlock from './CodeBlock.jsx';

/** The MCP endpoint of a key, and how each client connects to it. */
const McpGatewaySetup: Component<{ agentName: string }> = (props) => {
  const [key] = createResource(
    () => props.agentName,
    (name) => getAgentKey(name).catch(() => undefined),
  );
  const secret = () => key()?.apiKey ?? 'mnfst_YOUR_KEY';
  const masked = () => (key()?.keyPrefix ? `${key()!.keyPrefix}...` : 'mnfst_YOUR_KEY');
  const endpoint = mcpGatewayEndpoint();
  const shown = createMemo(() => gatewayClientSetups(endpoint, masked()));
  const [activeId, setActiveId] = createSignal(shown()[0].id);
  const pick = (setups: ReturnType<typeof gatewayClientSetups>) =>
    setups.find(({ id }) => id === activeId()) ?? setups[0];

  return (
    <div class="panel">
      <div class="panel__title">Connect your agent</div>
      <p class="integration-panel__desc">
        Point the agent's MCP client at this endpoint, with this key as the bearer token. It gets
        the tools turned on below. The snippet is copied with the full key.
      </p>
      <CodeBlock code={endpoint} language="bash" />
      <div class="integration-panel__tabs mcp-setup__tabs">
        <div class="panel__tabs" role="tablist" aria-label="MCP client">
          <For each={shown()}>
            {(client) => (
              <button
                type="button"
                class="panel__tab"
                classList={{ 'panel__tab--active': activeId() === client.id }}
                role="tab"
                aria-selected={activeId() === client.id}
                onClick={() => setActiveId(client.id)}
              >
                <img class="panel__tab-icon" src={client.icon} alt="" width="16" height="16" />
                {client.label}
              </button>
            )}
          </For>
        </div>
      </div>
      <CodeBlock
        code={pick(shown()).code}
        copyText={pick(gatewayClientSetups(endpoint, secret())).code}
        language={pick(shown()).language}
      />
    </div>
  );
};

export default McpGatewaySetup;
