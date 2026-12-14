import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { McpOperator } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { result } from '../tool-result';

/**
 * Label tools. Reads the same service as GET /api/v1/labels, so the names and
 * values an AI client sees match the dashboard filters and the CLI.
 */
export function registerLabelTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
): void {
  server.registerTool(
    'manifest_label_list',
    {
      title: 'List labels',
      description:
        'List every label name of the workspace with its values, the number of keys that carry each value and when a request last carried it.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () =>
      result((async () => ({ labels: await deps.tenantLabels.list(operator.tenantId) }))()),
  );
}
