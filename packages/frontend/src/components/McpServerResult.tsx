import { For, Show, type Component } from 'solid-js';
import type { McpServerDetail } from 'manifest-shared';

export const toolCountLabel = (count: number): string =>
  `${count} ${count === 1 ? 'tool' : 'tools'}`;

/**
 * What came out of the last connection to a server: its tools, or why there are
 * none. Names and descriptions come from the server, so they stay plain text.
 */
const McpServerResult: Component<{ server: McpServerDetail }> = (props) => (
  <div class="mcp-result" role="status">
    <Show
      when={props.server.last_error}
      fallback={
        <p class="mcp-result__ok">
          Connected. {props.server.name} has {toolCountLabel(props.server.tool_count)}.
        </p>
      }
    >
      <p class="mcp-result__error">{props.server.last_error}</p>
      <Show when={props.server.tool_count > 0}>
        <p class="mcp-result__note">
          Keys keep the {toolCountLabel(props.server.tool_count)} read before.
        </p>
      </Show>
    </Show>
    <Show when={props.server.tools.length > 0}>
      <ul class="mcp-result__list" tabindex="0" aria-label="Tools">
        <For each={props.server.tools}>
          {(tool) => (
            <li>
              <code>{tool.exposed_name}</code>
              <Show when={tool.description}>
                <span class="mcp-tool__desc">{tool.description}</span>
              </Show>
            </li>
          )}
        </For>
      </ul>
    </Show>
    <Show when={props.server.skipped_tools.length > 0}>
      <p class="mcp-result__note">
        {toolCountLabel(props.server.skipped_tools.length)} left out, because agents could not call
        them:
      </p>
      <ul class="mcp-result__list" tabindex="0" aria-label="Skipped tools">
        <For each={props.server.skipped_tools}>
          {(tool) => (
            <li>
              <code>{tool.name}</code>
              <span class="mcp-tool__desc">{tool.reason}</span>
            </li>
          )}
        </For>
      </ul>
    </Show>
  </div>
);

export default McpServerResult;
