import { createResource, createSignal, For, Show, type Component } from 'solid-js';
import type { McpToolCallStatus } from 'manifest-shared';
import { getMcpToolCalls } from '../services/api/mcp-servers.js';
import { formatDuration, formatTime } from '../services/formatters.js';
import { mcpPing } from '../services/sse.js';
import ErrorState from './ErrorState.jsx';
import SkeletonRows from './SkeletonRows.jsx';

const FIRST = 20;
const MOST = 100;

const OUTCOMES: Record<McpToolCallStatus, { label: string; tone: 'ok' | 'error' | 'neutral' }> = {
  success: { label: 'Success', tone: 'ok' },
  tool_error: { label: 'Tool error', tone: 'error' },
  failed: { label: 'Failed', tone: 'error' },
  refused: { label: 'Refused', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** The latest tool calls of a key. Follows new calls live. */
const McpToolCallLog: Component<{ agentName: string }> = (props) => {
  const [limit, setLimit] = createSignal(FIRST);
  const [page, { refetch }] = createResource(
    () => ({ agent_name: props.agentName, limit: limit(), ping: mcpPing() }),
    ({ agent_name, limit: size }) => getMcpToolCalls({ agent_name, limit: size }),
  );
  const calls = () => (page.error ? [] : (page.latest?.items ?? []));

  return (
    <div class="panel">
      <div class="panel__title">Recent tool calls</div>
      <p class="integration-panel__desc">
        Manifest logs which tool was called, the outcome and the time it took. It never stores
        arguments or results.
      </p>
      <Show
        when={!page.error}
        fallback={<ErrorState error={page.error} onRetry={() => void refetch()} />}
      >
        <Show
          when={!page.latest || calls().length > 0}
          fallback={<div class="empty-state">No tool calls yet</div>}
        >
          <div style="overflow-x: auto;">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Server</th>
                  <th>Tool</th>
                  <th>Outcome</th>
                  <th>Duration</th>
                </tr>
              </thead>
              <tbody>
                <Show
                  when={page.latest}
                  fallback={<SkeletonRows rows={3} widths={['60%', '50%', '60%', '40%', '30%']} />}
                >
                  <For each={calls()}>
                    {(call) => (
                      <tr>
                        <td style="white-space: nowrap;">{formatTime(call.timestamp)}</td>
                        <td>{call.server_name ?? (call.server_slug || '—')}</td>
                        <td>
                          <code>{call.tool}</code>
                        </td>
                        <td>
                          <span class={`status-badge status-badge--${OUTCOMES[call.status].tone}`}>
                            {OUTCOMES[call.status].label}
                          </span>
                          <Show when={call.error}>
                            <div class="mcp-server__error">{call.error}</div>
                          </Show>
                        </td>
                        <td>{formatDuration(call.duration_ms)}</td>
                      </tr>
                    )}
                  </For>
                </Show>
              </tbody>
            </table>
          </div>
          <Show when={page.latest?.next_cursor && limit() === FIRST}>
            <button
              type="button"
              class="btn btn--outline btn--sm mcp-log__more"
              onClick={() => setLimit(MOST)}
            >
              Show more
            </button>
          </Show>
        </Show>
      </Show>
    </div>
  );
};

export default McpToolCallLog;
