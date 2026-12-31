import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { LIST_VIEW_ACTIONS, LIST_VIEW_IDS, LIST_VIEW_POSITIONS } from 'manifest-shared';
import { McpOperator, MCP_WRITE_SCOPE } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { result } from '../tool-result';

const LIST = z
  .enum(LIST_VIEW_IDS)
  .describe(
    'Which dashboard list: "keys" (the Keys list), "requests" (the Requests log) or "models" (the Models page).',
  );
const COLUMN_REF =
  'A column id from manifest_list_view_get ("tag:team", "cost"), a tag name ("team") or a heading ("Last active").';

const UPDATE_SCHEMA = z.strictObject({
  list: LIST,
  action: z
    .enum([...LIST_VIEW_ACTIONS, 'reset'])
    .describe(
      'hide: remove a column from the list (a tag stays on its keys). show: bring a hidden column back. ' +
        'rename: change a heading (the tag keeps its name). move: put a column elsewhere. ' +
        'reset: back to the default columns, every tag name shown.',
    ),
  column: z
    .string()
    .min(1)
    .max(60)
    .optional()
    .describe(`The column to change. Required unless the action is "reset". ${COLUMN_REF}`),
  label: z
    .string()
    .max(200)
    .optional()
    .describe(
      'rename: the new heading, at most 40 characters. Leave it out to restore the default one.',
    ),
  before: z.string().min(1).max(60).optional().describe('move: the column this one goes before.'),
  after: z.string().min(1).max(60).optional().describe('move: the column this one goes after.'),
  position: z
    .enum(LIST_VIEW_POSITIONS)
    .optional()
    .describe('move: to one end of the list. A move takes one of before, after and position.'),
});

/**
 * The columns of the dashboard lists. Reads and writes go through the service
 * the dashboard and the `mnfst view` commands use, so a column an AI client
 * hides is hidden in the dashboard.
 */
export function registerListViewTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
): void {
  server.registerTool(
    'manifest_list_view_get',
    {
      title: 'Get the columns of a list',
      description:
        'The columns a dashboard list shows, in order, and the ones it can show and does not (hidden). ' +
        'Every tag name in use is a column ("tag:<name>") unless it was hidden; the key platform is one too.',
      inputSchema: z.strictObject({ list: LIST }),
      annotations: { readOnlyHint: true },
    },
    async ({ list }) => result(deps.listViews.get(operator.tenantId, list)),
  );

  if (!operator.scopes.has(MCP_WRITE_SCOPE)) return;

  server.registerTool(
    'manifest_list_view_update',
    {
      title: 'Change the columns of a list',
      description:
        'Hide, show, rename or move one column of a dashboard list, or reset the list. ' +
        'The change applies to the whole workspace and answers the new columns. ' +
        'It never changes a tag: hiding or renaming a column leaves the tag on its keys.',
      inputSchema: UPDATE_SCHEMA,
      annotations: { idempotentHint: true },
    },
    async ({ list, action, column, ...rest }) =>
      result(
        (async () => {
          if (action === 'reset') return deps.listViews.reset(operator.tenantId, list);
          if (!column) throw new Error(`The "${action}" action needs a column.`);
          return deps.listViews.apply(operator.tenantId, list, { action, column, ...rest });
        })(),
      ),
  );
}
