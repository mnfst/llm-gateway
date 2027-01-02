import { A, useParams } from '@solidjs/router';
import { createResource, For, Show, type Component } from 'solid-js';
import type { AgentMcpServer } from 'manifest-shared';
import AgentMcpServerCard from '../components/AgentMcpServerCard.jsx';
import ErrorState from '../components/ErrorState.jsx';
import McpGatewaySetup from '../components/McpGatewaySetup.jsx';
import McpToolCallLog from '../components/McpToolCallLog.jsx';
import SkeletonText from '../components/SkeletonText.jsx';
import { getAgentMcpServers } from '../services/api/mcp-servers.js';

const KeyMcpServers: Component<{ agentName: string }> = (props) => {
  const [servers, { mutate, refetch }] = createResource(() => props.agentName, getAgentMcpServers);
  const rows = () => (servers.error ? [] : (servers.latest ?? []));

  const replace = (changed: AgentMcpServer) =>
    mutate((all) => all?.map((server) => (server.id === changed.id ? changed : server)));

  return (
    <div>
      <McpGatewaySetup agentName={props.agentName} />

      <h2 class="settings-section__title">Servers and tools</h2>
      <Show
        when={!servers.error}
        fallback={<ErrorState error={servers.error} onRetry={() => void refetch()} />}
      >
        <Show when={servers.latest} fallback={<SkeletonText width="100%" />}>
          <Show
            when={rows().length > 0}
            fallback={
              <div class="panel empty-state">
                <div class="empty-state__title">No MCP servers yet</div>
                <p>
                  Add one on the <A href="/providers/mcp-servers">MCP servers</A> page, then turn it
                  on here.
                </p>
              </div>
            }
          >
            <For each={rows()}>
              {(server) => (
                <AgentMcpServerCard
                  agentName={props.agentName}
                  server={server}
                  onChange={replace}
                />
              )}
            </For>
          </Show>
        </Show>
      </Show>

      <McpToolCallLog agentName={props.agentName} />
    </div>
  );
};

/**
 * The MCP tab of a key: its endpoint, the servers and tools it may use, its calls.
 * Rebuilt for each key: what the last one had must not show, or be edited, while
 * the next one loads.
 */
const AgentMcpServers: Component = () => {
  const params = useParams<{ agentName: string }>();
  return (
    <Show when={decodeURIComponent(params.agentName)} keyed>
      {(agentName) => <KeyMcpServers agentName={agentName} />}
    </Show>
  );
};

export default AgentMcpServers;
