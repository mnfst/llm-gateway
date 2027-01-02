import { createResource, createSignal, For, Show, type Component } from 'solid-js';
import { Meta, Title } from '@solidjs/meta';
import type { McpServerSummary } from 'manifest-shared';
import DeleteMcpServerModal from '../../components/DeleteMcpServerModal.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import McpServerModal from '../../components/McpServerModal.jsx';
import { toolCountLabel } from '../../components/McpServerResult.jsx';
import SkeletonRows from '../../components/SkeletonRows.jsx';
import { getMcpServers, refreshMcpServer } from '../../services/api/mcp-servers.js';
import { formatTimeAgo } from '../../services/formatters.js';
import { toast } from '../../services/toast-store.js';

type Dialog = { kind: 'add' } | { kind: 'edit' | 'delete'; server: McpServerSummary };

/** The MCP servers of the workspace. Which key uses which is set on the key's own tab. */
const McpServers: Component = () => {
  const [servers, { refetch }] = createResource(getMcpServers);
  const [dialog, setDialog] = createSignal<Dialog | null>(null);
  const [refreshing, setRefreshing] = createSignal<string | null>(null);
  const rows = () => (servers.error ? [] : (servers.latest ?? []));

  const refresh = async (server: McpServerSummary) => {
    setRefreshing(server.id);
    try {
      const { last_error, tool_count } = await refreshMcpServer(server.id);
      if (last_error) toast.error(last_error);
      else toast.success(`${server.name}: ${toolCountLabel(tool_count)}`);
      await refetch();
    } catch {
      // fetchMutate already shows the error.
    } finally {
      setRefreshing(null);
    }
  };

  const serverRow = (server: McpServerSummary) => (
    <tr>
      <td>
        <div class="mcp-server__name">{server.name}</div>
        <div class="mcp-server__url" title={server.url}>
          {server.url}
        </div>
      </td>
      <td>
        <code>{server.slug}_</code>
      </td>
      <td>
        <Show
          when={server.last_error}
          fallback={<span class="status-badge status-badge--ok">Connected</span>}
        >
          <span class="status-badge status-badge--error">Error</span>
          <div class="mcp-server__error">{server.last_error}</div>
        </Show>
      </td>
      <td>
        {toolCountLabel(server.tool_count)}
        <div class="mcp-server__url">
          {server.skipped_tool_count > 0 ? `${server.skipped_tool_count} left out, ` : ''}
          {server.tools_read_at ? `read ${formatTimeAgo(server.tools_read_at)}` : 'never read'}
        </div>
      </td>
      <td>
        <div class="mcp-server__actions">
          <button
            type="button"
            class="btn btn--outline btn--sm"
            disabled={refreshing() !== null}
            aria-label={`Refresh the tools of ${server.name}`}
            onClick={() => void refresh(server)}
          >
            {refreshing() === server.id ? <span class="spinner" /> : 'Refresh tools'}
          </button>
          <button
            type="button"
            class="btn btn--ghost btn--sm"
            aria-label={`Edit ${server.name}`}
            onClick={() => setDialog({ kind: 'edit', server })}
          >
            Edit
          </button>
          <button
            type="button"
            class="btn btn--ghost btn--sm"
            aria-label={`Delete ${server.name}`}
            onClick={() => setDialog({ kind: 'delete', server })}
          >
            Delete
          </button>
        </div>
      </td>
    </tr>
  );

  const table = () => (
    <div class="panel" style="padding: 0; overflow-x: auto;">
      <table class="data-table mcp-servers">
        <thead>
          <tr>
            <th>Server</th>
            <th>Tool prefix</th>
            <th>Status</th>
            <th>Tools</th>
            <th>
              <span class="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <Show
            when={servers.latest}
            fallback={<SkeletonRows rows={3} widths={['60%', '50%', '40%', '40%', '70%']} />}
          >
            <For each={rows()}>{serverRow}</For>
          </Show>
        </tbody>
      </table>
    </div>
  );

  const close = () => setDialog(null);
  const edited = () => {
    const current = dialog();
    return current?.kind === 'edit' ? current.server : undefined;
  };
  const deleted = () => {
    const current = dialog();
    return current?.kind === 'delete' ? current.server : undefined;
  };

  return (
    <div class="container--lg">
      <Title>MCP servers - Manifest</Title>
      <Meta name="description" content="Connect MCP servers and give their tools to your keys." />
      <div class="page-header">
        <div>
          <h1 class="page-header__title">MCP servers</h1>
          <p class="page-header__subtitle">
            Connect MCP servers once, then choose on each key which of their tools it may use
          </p>
        </div>
        <button
          type="button"
          class="btn btn--primary btn--sm"
          onClick={() => setDialog({ kind: 'add' })}
        >
          Add MCP server
        </button>
      </div>

      <Show
        when={!servers.error}
        fallback={<ErrorState error={servers.error} onRetry={() => void refetch()} />}
      >
        <Show
          when={!servers.latest || rows().length > 0}
          fallback={
            <div class="panel empty-state">
              <div class="empty-state__title">No MCP servers yet</div>
              <p>
                Add one to give your agents its tools through a single endpoint. Its credentials
                stay in Manifest.
              </p>
            </div>
          }
        >
          {table()}
        </Show>
      </Show>

      <Show when={dialog()?.kind === 'add' || edited()}>
        <McpServerModal server={edited()} onClose={close} onSaved={refetch} />
      </Show>
      <Show when={deleted()}>
        {(server) => (
          <DeleteMcpServerModal
            server={server()}
            onClose={close}
            onDeleted={async () => {
              // The row goes first, so the focus is not given back to its button.
              await refetch();
              close();
            }}
          />
        )}
      </Show>
    </div>
  );
};

export default McpServers;
