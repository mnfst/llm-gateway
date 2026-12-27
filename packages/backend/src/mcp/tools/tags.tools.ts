import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { MAX_LISTED_TAG_VALUES } from 'manifest-shared';
import { McpOperator } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { result } from '../tool-result';

/**
 * Tag tools. Reads the same service as GET /api/v1/tags, so the names and
 * values an AI client sees match the dashboard filters and the CLI.
 */
export function registerTagTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
): void {
  server.registerTool(
    'manifest_tag_list',
    {
      title: 'List tags',
      description:
        'List every tag name of the workspace with its values, the number of keys that carry each value and when a key was last given it (last_seen_at moves at most once an hour). ' +
        `A name lists at most ${MAX_LISTED_TAG_VALUES} values, the most recently seen first; value_count is how many it has in total.`,
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true },
    },
    async () => result((async () => ({ tags: await deps.tenantTags.list(operator.tenantId) }))()),
  );
}
